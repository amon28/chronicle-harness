// See qnn.h (decision 324). Built against QAIRT's headers, which scripts/fetch-qnn.sh puts outside git.
#include "qnn.h"

#include <chrono>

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

// floats → a tensor's type (every value written: no zeroing first)
void packTo(int dataType, float scale, int32_t offset, size_t count, const float *src, std::vector<uint8_t> &raw) {
    raw.resize(count * bytesOf(dataType));
    if (!src) {
        std::fill(raw.begin(), raw.end(), 0);
        return;
    }
    auto q = [&](float v, float lo, float hi) { return std::fmin(std::fmax(std::nearbyint(v / scale) - (float)offset, lo), hi); };
    uint8_t *d = raw.data();
    switch (dataType) {
    case QNN_DATATYPE_FLOAT_16:
        for (size_t i = 0; i < count; i++) reinterpret_cast<uint16_t *>(d)[i] = toHalf(src[i]);
        break;
    case QNN_DATATYPE_FLOAT_32: memcpy(d, src, count * 4); break;
    case QNN_DATATYPE_UFIXED_POINT_8:
        for (size_t i = 0; i < count; i++) d[i] = (uint8_t)q(src[i], 0, 255);
        break;
    case QNN_DATATYPE_SFIXED_POINT_8:
        for (size_t i = 0; i < count; i++) d[i] = (uint8_t)(int8_t)q(src[i], -128, 127);
        break;
    case QNN_DATATYPE_UFIXED_POINT_16:
        for (size_t i = 0; i < count; i++) reinterpret_cast<uint16_t *>(d)[i] = (uint16_t)q(src[i], 0, 65535);
        break;
    case QNN_DATATYPE_SFIXED_POINT_16:
        for (size_t i = 0; i < count; i++) reinterpret_cast<int16_t *>(d)[i] = (int16_t)q(src[i], -32768, 32767);
        break;
    }
}

void unpackFrom(int dataType, float scale, int32_t offset, size_t count, const uint8_t *raw, float *dst) {
    for (size_t i = 0; i < count; i++) {
        float v = 0;
        switch (dataType) {
        case QNN_DATATYPE_FLOAT_16: v = fromHalf(reinterpret_cast<const uint16_t *>(raw)[i]); break;
        case QNN_DATATYPE_FLOAT_32: v = reinterpret_cast<const float *>(raw)[i]; break;
        case QNN_DATATYPE_UFIXED_POINT_8: v = ((float)raw[i] + (float)offset) * scale; break;
        case QNN_DATATYPE_SFIXED_POINT_8: v = ((float)(int8_t)raw[i] + (float)offset) * scale; break;
        case QNN_DATATYPE_UFIXED_POINT_16: v = ((float)reinterpret_cast<const uint16_t *>(raw)[i] + (float)offset) * scale; break;
        case QNN_DATATYPE_SFIXED_POINT_16: v = ((float)reinterpret_cast<const int16_t *>(raw)[i] + (float)offset) * scale; break;
        }
        dst[i] = v;
    }
}

void pack(Port &p, const float *src) { packTo(p.dataType, p.scale, p.offset, p.count, src, p.raw); }
void unpack(const Port &p, float *dst) { unpackFrom(p.dataType, p.scale, p.offset, p.count, p.raw.data(), dst); }
bool sameType(const Port &p, const Bytes &b) { return p.dataType == b.dataType && p.scale == b.scale && p.offset == b.offset && p.count == b.count && b.b.size() == p.count * bytesOf(p.dataType); }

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

// the same over a buffer the caller keeps (Bytes of the port's own type)
Qnn_Tensor_t tensorOver(Port &p, Qnn_TensorType_t type, const std::vector<uint8_t> &buf) {
    Qnn_Tensor_t t = tensorFor(p, type);
    t.v1.clientBuf.data = const_cast<uint8_t *>(buf.data()); // read only, for an input
    t.v1.clientBuf.dataSize = (uint32_t)buf.size();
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

RunStats &runStats() {
    static RunStats s;
    return s;
}

bool Graph::run(const std::map<std::string, In> &in, const std::map<std::string, Out> &out, std::string *err) {
    if (!graph_) {
        *err = "a model part is not open";
        return false;
    }
    const auto t0 = std::chrono::steady_clock::now();
    std::vector<Qnn_Tensor_t> ti, to;
    std::vector<float> tmp;
    for (auto &p : in_) {
        if (p.fixed) {
            ti.push_back(tensorFor(p, QNN_TENSOR_TYPE_APP_WRITE));
            continue;
        }
        auto it = in.find(p.name);
        if (it == in.end()) {
            *err = "a model part needs " + p.name + ", which this engine does not give";
            return false;
        }
        const In &v = it->second;
        const size_t n = v.b ? v.b->count : v.f->size();
        if (n != p.count) {
            *err = "a model part takes " + std::to_string(p.count) + " values for " + p.name + ", not " + std::to_string(n);
            return false;
        }
        if (v.b && sameType(p, *v.b)) {
            ti.push_back(tensorOver(p, QNN_TENSOR_TYPE_APP_WRITE, v.b->b)); // as it is: no conversion, no copy
            continue;
        }
        if (v.b) { // another type than this port's: through floats
            tmp.resize(n);
            unpackFrom(v.b->dataType, v.b->scale, v.b->offset, n, v.b->b.data(), tmp.data());
            pack(p, tmp.data());
        } else pack(p, v.f->data());
        ti.push_back(tensorFor(p, QNN_TENSOR_TYPE_APP_WRITE));
    }
    for (auto &p : out_) {
        auto it = out.find(p.name);
        if (it == out.end()) {
            *err = "a model part gives " + p.name + ", which this engine does not expect";
            return false;
        }
        const Out &o = it->second;
        if (o.f && o.f->size() != p.count) {
            *err = "a model part gives " + std::to_string(p.count) + " values for " + p.name + ", not " + std::to_string(o.f->size());
            return false;
        }
        if (o.b) {
            Bytes &b = *o.b;
            b.dataType = p.dataType, b.scale = p.scale, b.offset = p.offset, b.count = p.count;
            b.b.resize(p.count * bytesOf(p.dataType)); // the graph writes every value
            to.push_back(tensorOver(p, QNN_TENSOR_TYPE_APP_READ, b.b));
        } else {
            p.raw.resize(p.count * bytesOf(p.dataType));
            to.push_back(tensorFor(p, QNN_TENSOR_TYPE_APP_READ));
        }
    }
    const auto t1 = std::chrono::steady_clock::now();
    Qnn_ErrorHandle_t r = rt_->impl()->qnn.graphExecute((Qnn_GraphHandle_t)graph_, ti.data(), (uint32_t)ti.size(), to.data(), (uint32_t)to.size(), nullptr, nullptr);
    const auto t2 = std::chrono::steady_clock::now();
    if (r != QNN_SUCCESS) {
        *err = "the NPU stopped while drawing (error " + std::to_string((unsigned long)r) + ")";
        return false;
    }
    for (auto &p : out_) {
        const Out &o = out.at(p.name);
        if (o.f) unpack(p, o.f->data());
    }
    const auto t3 = std::chrono::steady_clock::now();
    RunStats &s = runStats();
    s.execMs += std::chrono::duration<double, std::milli>(t2 - t1).count();
    s.hostMs += std::chrono::duration<double, std::milli>((t1 - t0) + (t3 - t2)).count();
    s.runs++;
    return true;
}

bool Graph::packInput(const std::string &name, const std::vector<float> &v, Bytes *out) const {
    for (const auto &p : in_)
        if (p.name == name && v.size() == p.count) {
            out->dataType = p.dataType, out->scale = p.scale, out->offset = p.offset, out->count = p.count;
            packTo(p.dataType, p.scale, p.offset, p.count, v.data(), out->b);
            return true;
        }
    return false;
}

bool Graph::scaleFixed(const std::string &prefix, float f) {
    for (const auto &p : in_)
        if (p.fixed && p.name.compare(0, prefix.size(), prefix) == 0 && p.dataType != QNN_DATATYPE_FLOAT_16 && p.dataType != QNN_DATATYPE_FLOAT_32) return false;
    for (auto &p : in_) {
        if (!p.fixed || p.name.compare(0, prefix.size(), prefix) != 0) continue;
        if (p.dataType == QNN_DATATYPE_FLOAT_32) {
            float *d = reinterpret_cast<float *>(p.raw.data());
            for (size_t i = 0; i < p.count; i++) d[i] *= f;
        } else {
            uint16_t *d = reinterpret_cast<uint16_t *>(p.raw.data());
            for (size_t i = 0; i < p.count; i++)
                if (d[i] & 0x7fff) d[i] = toHalf(fromHalf(d[i]) * f);
        }
    }
    return true;
}

bool Graph::setFixedBytes(const std::string &name, int dataType, float scale, int32_t offset, size_t count, std::vector<uint8_t> &&bytes) {
    for (auto &p : in_)
        if (p.name == name) {
            if (p.dataType != dataType || p.scale != scale || p.offset != offset || p.count != count || bytes.size() != count * bytesOf(dataType)) return false;
            p.raw = std::move(bytes);
            p.fixed = true;
            return true;
        }
    return false;
}

std::vector<const Port *> Graph::fixedInputs() const {
    std::vector<const Port *> v;
    for (const auto &p : in_)
        if (p.fixed) v.push_back(&p);
    return v;
}

bool Graph::setFixed(const std::string &name, const std::vector<float> &v, std::string *err) {
    for (auto &p : in_)
        if (p.name == name) {
            if (v.size() != p.count) {
                *err = "a model part takes " + std::to_string(p.count) + " values for " + name + ", not " + std::to_string(v.size());
                return false;
            }
            pack(p, v.data());
            p.fixed = true;
            return true;
        }
    *err = "a model part has no input " + name;
    return false;
}

} // namespace anima
