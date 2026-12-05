// See qnn.h (decision 324). Built against QAIRT's headers, which scripts/fetch-qnn.sh puts outside git.
#include "qnn.h"

#include <dlfcn.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstring>

#include "HTP/QnnHtpDevice.h"
#include "HTP/QnnHtpPerfInfrastructure.h"
#include "QnnInterface.h"
#include "System/QnnSystemInterface.h"

namespace anima {

uint16_t toHalf(float f) {
    _Float16 h = (_Float16)f;
    uint16_t u;
    memcpy(&u, &h, 2);
    return u;
}
float fromHalf(uint16_t u) {
    _Float16 h;
    memcpy(&h, &u, 2);
    return (float)h;
}

namespace {

void logToStderr(const char *fmt, QnnLog_Level_t level, uint64_t, va_list args) {
    if (level > QNN_LOG_LEVEL_WARN) return;
    // one write a line: the runtime's threads log at once, and the app reads this stream line by line
    char buf[1024];
    int n = snprintf(buf, sizeof buf, "qnn: ");
    int m = vsnprintf(buf + n, sizeof buf - (size_t)n - 1, fmt, args);
    size_t len = std::min(sizeof buf - 2, (size_t)n + (size_t)std::max(0, m));
    while (len > (size_t)n && (buf[len - 1] == '\n' || buf[len - 1] == '\r')) len--; // its own line end, if it has one
    buf[len] = '\n';
    (void)!write(2, buf, len + 1);
}

// a file mapped for reading, unmapped when it goes
struct Mapped {
    void *p = nullptr;
    size_t n = 0;
    explicit Mapped(const std::string &path) {
        int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC);
        if (fd < 0) return;
        struct stat st {};
        if (fstat(fd, &st) == 0 && st.st_size > 0) {
            void *m = mmap(nullptr, (size_t)st.st_size, PROT_READ, MAP_PRIVATE, fd, 0);
            if (m != MAP_FAILED) {
                p = m;
                n = (size_t)st.st_size;
            }
        }
        close(fd);
    }
    ~Mapped() {
        if (p) munmap(p, n);
    }
};

Port portOf(const Qnn_Tensor_t &t) {
    // versions 1 and 2 start with the same fields
    const Qnn_TensorV1_t &v = t.v1;
    Port p;
    p.id = v.id;
    p.name = v.name ? v.name : "";
    p.dataType = (int)v.dataType;
    p.count = 1;
    for (uint32_t i = 0; i < v.rank; i++) {
        p.dims.push_back(v.dimensions[i]);
        p.count *= v.dimensions[i];
    }
    if (v.quantizeParams.encodingDefinition == QNN_DEFINITION_DEFINED) {
        if (v.quantizeParams.quantizationEncoding == QNN_QUANTIZATION_ENCODING_SCALE_OFFSET) {
            p.scale = v.quantizeParams.scaleOffsetEncoding.scale;
            p.offset = v.quantizeParams.scaleOffsetEncoding.offset;
        } else p.unknownQuant = true; // per-axis or another encoding: refused at load, not read as scale 1
    }
    return p;
}

size_t bytesOf(int type) {
    switch (type) {
    case QNN_DATATYPE_FLOAT_16:
    case QNN_DATATYPE_UFIXED_POINT_16:
    case QNN_DATATYPE_SFIXED_POINT_16:
        return 2;
    case QNN_DATATYPE_UFIXED_POINT_8:
    case QNN_DATATYPE_SFIXED_POINT_8:
        return 1;
    case QNN_DATATYPE_FLOAT_32:
        return 4;
    default:
        return 0;
    }
}

void pack(Port &p, const float *src) {
    p.raw.assign(p.count * bytesOf(p.dataType), 0);
    if (!src) return;
    auto q = [&](float v, float lo, float hi) { return std::fmin(std::fmax(std::nearbyint(v / p.scale) - (float)p.offset, lo), hi); };
    for (size_t i = 0; i < p.count; i++) {
        float v = src[i];
        switch (p.dataType) {
        case QNN_DATATYPE_FLOAT_16: reinterpret_cast<uint16_t *>(p.raw.data())[i] = toHalf(v); break;
        case QNN_DATATYPE_FLOAT_32: reinterpret_cast<float *>(p.raw.data())[i] = v; break;
        case QNN_DATATYPE_UFIXED_POINT_8: p.raw[i] = (uint8_t)q(v, 0, 255); break;
        case QNN_DATATYPE_SFIXED_POINT_8: p.raw[i] = (uint8_t)(int8_t)q(v, -128, 127); break;
        case QNN_DATATYPE_UFIXED_POINT_16: reinterpret_cast<uint16_t *>(p.raw.data())[i] = (uint16_t)q(v, 0, 65535); break;
        case QNN_DATATYPE_SFIXED_POINT_16: reinterpret_cast<int16_t *>(p.raw.data())[i] = (int16_t)q(v, -32768, 32767); break;
        }
    }
}

void unpack(const Port &p, float *dst) {
    for (size_t i = 0; i < p.count; i++) {
        float v = 0;
        switch (p.dataType) {
        case QNN_DATATYPE_FLOAT_16: v = fromHalf(reinterpret_cast<const uint16_t *>(p.raw.data())[i]); break;
        case QNN_DATATYPE_FLOAT_32: v = reinterpret_cast<const float *>(p.raw.data())[i]; break;
        case QNN_DATATYPE_UFIXED_POINT_8: v = ((float)p.raw[i] + (float)p.offset) * p.scale; break;
        case QNN_DATATYPE_SFIXED_POINT_8: v = ((float)(int8_t)p.raw[i] + (float)p.offset) * p.scale; break;
        case QNN_DATATYPE_UFIXED_POINT_16: v = ((float)reinterpret_cast<const uint16_t *>(p.raw.data())[i] + (float)p.offset) * p.scale; break;
        case QNN_DATATYPE_SFIXED_POINT_16: v = ((float)reinterpret_cast<const int16_t *>(p.raw.data())[i] + (float)p.offset) * p.scale; break;
        }
        dst[i] = v;
    }
}

Qnn_Tensor_t tensorFor(Port &p, Qnn_TensorType_t type) {
    Qnn_Tensor_t t = QNN_TENSOR_INIT;
    t.version = QNN_TENSOR_VERSION_1;
    t.v1.id = p.id;
    t.v1.name = p.name.c_str();
    t.v1.type = type;
    t.v1.dataFormat = QNN_TENSOR_DATA_FORMAT_FLAT_BUFFER;
    t.v1.dataType = (Qnn_DataType_t)p.dataType;
    if (p.scale != 1.f || p.offset != 0) {
        t.v1.quantizeParams.encodingDefinition = QNN_DEFINITION_DEFINED;
        t.v1.quantizeParams.quantizationEncoding = QNN_QUANTIZATION_ENCODING_SCALE_OFFSET;
        t.v1.quantizeParams.scaleOffsetEncoding.scale = p.scale;
        t.v1.quantizeParams.scaleOffsetEncoding.offset = p.offset;
    }
    t.v1.rank = (uint32_t)p.dims.size();
    t.v1.dimensions = p.dims.data();
    t.v1.memType = QNN_TENSORMEMTYPE_RAW;
    t.v1.clientBuf.data = p.raw.data();
    t.v1.clientBuf.dataSize = (uint32_t)p.raw.size();
    return t;
}

} // namespace

struct Runtime::Impl {
    void *lib = nullptr, *sysLib = nullptr;
    QNN_INTERFACE_VER_TYPE qnn{};
    QNN_SYSTEM_INTERFACE_VER_TYPE sys{};
    Qnn_LogHandle_t log = nullptr;
    Qnn_BackendHandle_t backend = nullptr;
    Qnn_DeviceHandle_t device = nullptr;
    QnnHtpDevice_PerfInfrastructure_t *perf = nullptr;
    uint32_t powerId = 0;
    bool hasPower = false;

    // a graph's inputs and outputs from the file, without opening it on the neural unit
    bool info(const Mapped &m, std::vector<std::pair<std::string, std::pair<std::vector<Port>, std::vector<Port>>>> *out, std::string *err) {
        QnnSystemContext_Handle_t h = nullptr;
        if (sys.systemContextCreate(&h) != QNN_SUCCESS) {
            *err = "the runtime could not read model files";
            return false;
        }
        const QnnSystemContext_BinaryInfo_t *bi = nullptr;
        Qnn_ContextBinarySize_t sz = 0;
        bool ok = sys.systemContextGetBinaryInfo(h, m.p, m.n, &bi, &sz) == QNN_SUCCESS && bi;
        if (ok) {
            uint32_t n = 0;
            const QnnSystemContext_GraphInfo_t *gs = nullptr;
            if (bi->version == QNN_SYSTEM_CONTEXT_BINARY_INFO_VERSION_1) n = bi->contextBinaryInfoV1.numGraphs, gs = bi->contextBinaryInfoV1.graphs;
            else if (bi->version == QNN_SYSTEM_CONTEXT_BINARY_INFO_VERSION_2) n = bi->contextBinaryInfoV2.numGraphs, gs = bi->contextBinaryInfoV2.graphs;
            else n = bi->contextBinaryInfoV3.numGraphs, gs = bi->contextBinaryInfoV3.graphs;
            for (uint32_t g = 0; g < n; g++) {
                const char *name = nullptr;
                uint32_t ni = 0, no = 0;
                const Qnn_Tensor_t *ti = nullptr, *to = nullptr;
                const auto &gi = gs[g];
                if (gi.version == QNN_SYSTEM_CONTEXT_GRAPH_INFO_VERSION_1)
                    name = gi.graphInfoV1.graphName, ni = gi.graphInfoV1.numGraphInputs, ti = gi.graphInfoV1.graphInputs,
                    no = gi.graphInfoV1.numGraphOutputs, to = gi.graphInfoV1.graphOutputs;
                else if (gi.version == QNN_SYSTEM_CONTEXT_GRAPH_INFO_VERSION_2)
                    name = gi.graphInfoV2.graphName, ni = gi.graphInfoV2.numGraphInputs, ti = gi.graphInfoV2.graphInputs,
                    no = gi.graphInfoV2.numGraphOutputs, to = gi.graphInfoV2.graphOutputs;
                else
                    name = gi.graphInfoV3.graphName, ni = gi.graphInfoV3.numGraphInputs, ti = gi.graphInfoV3.graphInputs,
                    no = gi.graphInfoV3.numGraphOutputs, to = gi.graphInfoV3.graphOutputs;
                std::vector<Port> ins, outs;
                for (uint32_t i = 0; i < ni; i++) ins.push_back(portOf(ti[i]));
                for (uint32_t i = 0; i < no; i++) outs.push_back(portOf(to[i]));
                out->push_back({name ? name : "", {ins, outs}});
            }
        } else *err = "not a model file for this runtime";
        sys.systemContextFree(h);
        return ok;
    }
};

Runtime::Runtime() = default;

Runtime::~Runtime() {
    if (!impl_) return;
    burst(false);
    if (impl_->hasPower) impl_->perf->destroyPowerConfigId(impl_->powerId);
    if (impl_->device) impl_->qnn.deviceFree(impl_->device);
    if (impl_->backend) impl_->qnn.backendFree(impl_->backend);
    if (impl_->log) impl_->qnn.logFree(impl_->log);
    // the libraries stay loaded: unloading the HTP backend while its threads end has crashed other apps
}

bool Runtime::open(const std::string &dir, std::string *err) {
    impl_ = std::make_unique<Impl>();
    Impl &I = *impl_;
    I.lib = dlopen((dir + "/libQnnHtp.so").c_str(), RTLD_NOW | RTLD_LOCAL);
    I.sysLib = dlopen((dir + "/libQnnSystem.so").c_str(), RTLD_NOW | RTLD_LOCAL);
    if (!I.lib || !I.sysLib) {
        *err = std::string("cannot load the NPU runtime: ") + dlerror();
        return false;
    }
    using GetFn = Qnn_ErrorHandle_t (*)(const QnnInterface_t ***, uint32_t *);
    using GetSysFn = Qnn_ErrorHandle_t (*)(const QnnSystemInterface_t ***, uint32_t *);
    auto get = (GetFn)dlsym(I.lib, "QnnInterface_getProviders");
    auto getSys = (GetSysFn)dlsym(I.sysLib, "QnnSystemInterface_getProviders");
    const QnnInterface_t **ps = nullptr;
    const QnnSystemInterface_t **ss = nullptr;
    uint32_t np = 0, ns = 0;
    if (!get || !getSys || get(&ps, &np) != QNN_SUCCESS || getSys(&ss, &ns) != QNN_SUCCESS || !np || !ns) {
        *err = "the NPU runtime has no providers";
        return false;
    }
    bool found = false;
    for (uint32_t i = 0; i < np && !found; i++)
        if (ps[i]->apiVersion.coreApiVersion.major == QNN_API_VERSION_MAJOR && ps[i]->apiVersion.coreApiVersion.minor >= QNN_API_VERSION_MINOR) {
            I.qnn = ps[i]->QNN_INTERFACE_VER_NAME;
            found = true;
        }
    if (!found) {
        *err = "the NPU runtime is too old for this engine";
        return false;
    }
    I.sys = ss[0]->QNN_SYSTEM_INTERFACE_VER_NAME;
    if (I.qnn.logCreate) I.qnn.logCreate(logToStderr, QNN_LOG_LEVEL_WARN, &I.log);
    if (I.qnn.backendCreate(I.log, nullptr, &I.backend) != QNN_SUCCESS) {
        *err = "the NPU backend did not start (is this a Snapdragon 8 Elite?)";
        return false;
    }
    if (I.qnn.deviceCreate && I.qnn.deviceCreate(I.log, nullptr, &I.device) != QNN_SUCCESS) {
        *err = "the NPU did not open";
        return false;
    }
    QnnDevice_Infrastructure_t infra = nullptr;
    if (I.qnn.deviceGetInfrastructure && I.qnn.deviceGetInfrastructure(&infra) == QNN_SUCCESS && infra) {
        auto *htp = reinterpret_cast<QnnHtpDevice_Infrastructure_t *>(infra);
        if (htp->infraType == QNN_HTP_DEVICE_INFRASTRUCTURE_TYPE_PERF) {
            I.perf = &htp->perfInfra;
            I.hasPower = I.perf->createPowerConfigId(0, 0, &I.powerId) == QNN_SUCCESS;
        }
    }
    return true;
}

void Runtime::burst(bool on) {
    if (!impl_ || !impl_->hasPower) return;
    QnnHtpPerfInfrastructure_PowerConfig_t dcvs = QNN_HTP_PERF_INFRASTRUCTURE_POWER_CONFIG_INIT;
    dcvs.option = QNN_HTP_PERF_INFRASTRUCTURE_POWER_CONFIGOPTION_DCVS_V3;
    auto &d = dcvs.dcvsV3Config;
    d.contextId = impl_->powerId;
    d.setDcvsEnable = 1;
    d.dcvsEnable = on ? 0 : 1;
    d.powerMode = on ? QNN_HTP_PERF_INFRASTRUCTURE_POWERMODE_PERFORMANCE_MODE : QNN_HTP_PERF_INFRASTRUCTURE_POWERMODE_POWER_SAVER_MODE;
    d.setSleepLatency = 1;
    d.sleepLatency = on ? 40 : 1000;
    d.setSleepDisable = 1;
    d.sleepDisable = on ? 1 : 0;
    d.setBusParams = 1;
    d.setCoreParams = 1;
    auto corner = on ? DCVS_VOLTAGE_VCORNER_MAX_VOLTAGE_CORNER : DCVS_VOLTAGE_VCORNER_SVS;
    d.busVoltageCornerMin = d.busVoltageCornerTarget = d.busVoltageCornerMax = corner;
    d.coreVoltageCornerMin = d.coreVoltageCornerTarget = d.coreVoltageCornerMax = corner;
    if (!on) {
        d.busVoltageCornerMin = d.coreVoltageCornerMin = DCVS_VOLTAGE_VCORNER_MIN_VOLTAGE_CORNER;
        d.busVoltageCornerMax = d.coreVoltageCornerMax = DCVS_VOLTAGE_VCORNER_MAX_VOLTAGE_CORNER;
    }
    QnnHtpPerfInfrastructure_PowerConfig_t lat = QNN_HTP_PERF_INFRASTRUCTURE_POWER_CONFIG_INIT;
    lat.option = QNN_HTP_PERF_INFRASTRUCTURE_POWER_CONFIGOPTION_RPC_CONTROL_LATENCY;
    lat.rpcControlLatencyConfig = 100;
    QnnHtpPerfInfrastructure_PowerConfig_t poll = QNN_HTP_PERF_INFRASTRUCTURE_POWER_CONFIG_INIT;
    poll.option = QNN_HTP_PERF_INFRASTRUCTURE_POWER_CONFIGOPTION_RPC_POLLING_TIME;
    poll.rpcPollingTimeConfig = on ? 9999 : 0;
    const QnnHtpPerfInfrastructure_PowerConfig_t *cfgs[] = {&dcvs, &lat, &poll, nullptr};
    impl_->perf->setPowerConfig(impl_->powerId, cfgs);
}

std::vector<std::string> Graph::names(Runtime &rt, const std::string &path, std::string *err) {
    std::vector<std::string> out;
    Mapped m(path);
    if (!m.p) {
        *err = "cannot read " + path;
        return out;
    }
    std::vector<std::pair<std::string, std::pair<std::vector<Port>, std::vector<Port>>>> gs;
    if (!rt.impl()->info(m, &gs, err)) return out;
    for (const auto &g : gs) out.push_back(g.first);
    return out;
}

bool Graph::load(Runtime &rt, const std::string &path, const std::string &graph, std::string *err) {
    release();
    rt_ = &rt;
    Runtime::Impl &I = *rt.impl();
    Mapped m(path);
    if (!m.p) {
        *err = "cannot read " + path;
        return false;
    }
    std::vector<std::pair<std::string, std::pair<std::vector<Port>, std::vector<Port>>>> gs;
    if (!I.info(m, &gs, err)) return false;
    const std::pair<std::string, std::pair<std::vector<Port>, std::vector<Port>>> *pick = nullptr;
    for (const auto &g : gs)
        if (graph.empty() ? gs.size() == 1 : g.first == graph) pick = &g;
    if (!pick) {
        *err = path.substr(path.rfind('/') + 1) + " has no graph " + (graph.empty() ? "(more than one)" : graph);
        return false;
    }
    std::string name = pick->first;
    in_ = pick->second.first;
    out_ = pick->second.second;
    for (auto *ps : {&in_, &out_})
        for (auto &p : *ps)
            if (!bytesOf(p.dataType) || p.unknownQuant) {
                *err = "a tensor type this engine does not know in " + path + " (" + p.name + ")";
                return false;
            }
    // only this graph (one picture size) is opened: the others would take memory too
    const char *only[] = {name.c_str(), nullptr};
    QnnContext_Config_t enable = QNN_CONTEXT_CONFIG_INIT;
    enable.option = QNN_CONTEXT_CONFIG_ENABLE_GRAPHS;
    enable.enableGraphs = only;
    const QnnContext_Config_t *cfg[] = {&enable, nullptr};
    Qnn_ContextHandle_t ctx = nullptr;
    if (I.qnn.contextCreateFromBinary(I.backend, I.device, gs.size() > 1 ? cfg : nullptr, m.p, m.n, &ctx, nullptr) != QNN_SUCCESS || !ctx) {
        *err = "the NPU could not open " + path.substr(path.rfind('/') + 1) + " (not enough memory, or files for another chip)";
        return false;
    }
    ctx_ = ctx;
    Qnn_GraphHandle_t g = nullptr;
    if (I.qnn.graphRetrieve(ctx, name.c_str(), &g) != QNN_SUCCESS || !g) {
        *err = "the NPU could not open graph " + name;
        release();
        return false;
    }
    graph_ = g;
    return true;
}

void Graph::release() {
    if (ctx_ && rt_) rt_->impl()->qnn.contextFree((Qnn_ContextHandle_t)ctx_, nullptr);
    ctx_ = nullptr;
    graph_ = nullptr;
    in_.clear();
    out_.clear();
}

bool Graph::run(const std::map<std::string, const std::vector<float> *> &in, const std::map<std::string, std::vector<float> *> &out, std::string *err) {
    if (!graph_) {
        *err = "a model part is not open";
        return false;
    }
    std::vector<Qnn_Tensor_t> ti, to;
    for (auto &p : in_) {
        auto it = in.find(p.name);
        if (it == in.end()) {
            *err = "a model part needs " + p.name + ", which this engine does not give";
            return false;
        }
        if (it->second->size() != p.count) {
            *err = "a model part takes " + std::to_string(p.count) + " values for " + p.name + ", not " + std::to_string(it->second->size());
            return false;
        }
        pack(p, it->second->data());
        ti.push_back(tensorFor(p, QNN_TENSOR_TYPE_APP_WRITE));
    }
    for (auto &p : out_) {
        auto it = out.find(p.name);
        if (it == out.end()) {
            *err = "a model part gives " + p.name + ", which this engine does not expect";
            return false;
        }
        if (it->second->size() != p.count) {
            *err = "a model part gives " + std::to_string(p.count) + " values for " + p.name + ", not " + std::to_string(it->second->size());
            return false;
        }
        p.raw.assign(p.count * bytesOf(p.dataType), 0);
        to.push_back(tensorFor(p, QNN_TENSOR_TYPE_APP_READ));
    }
    Qnn_ErrorHandle_t r = rt_->impl()->qnn.graphExecute((Qnn_GraphHandle_t)graph_, ti.data(), (uint32_t)ti.size(), to.data(), (uint32_t)to.size(), nullptr, nullptr);
    if (r != QNN_SUCCESS) {
        *err = "the NPU stopped while drawing (error " + std::to_string((unsigned long)r) + ")";
        return false;
    }
    for (auto &p : out_) unpack(p, out.at(p.name)->data());
    return true;
}

} // namespace anima
