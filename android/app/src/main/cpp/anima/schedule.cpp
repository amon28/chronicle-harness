// Noise schedules for Anima Turbo (decision 541): ComfyUI's, for its ModelSamplingDiscreteFlow at shift 3 – 1000 levels
// sigma(t) = 3t / (1 + 2t), t = 1/1000 .. 1; timestep(sigma) = 1000 sigma (not the inverse: ComfyUI's own quirk, kept so
// "normal" and "sgm_uniform" fall where they fall there).
#include "schedule.h"

#include <algorithm>
#include <cmath>

namespace anima {
namespace {

const double SHIFT = 3.0;
double sigmaAt(double t) { return SHIFT * t / (1.0 + (SHIFT - 1.0) * t); }
std::vector<double> table() {
    std::vector<double> t(1000);
    for (int i = 0; i < 1000; i++) t[(size_t)i] = sigmaAt((i + 1) / 1000.0);
    return t;
}

// the regularized incomplete beta function and its inverse, for the "beta" schedule (scipy's beta.ppf there)
double betaCf(double a, double b, double x) {
    const double EPS = 3e-14, TINY = 1e-300;
    double qab = a + b, qap = a + 1.0, qam = a - 1.0, c = 1.0, d = 1.0 - qab * x / qap;
    if (std::fabs(d) < TINY) d = TINY;
    d = 1.0 / d;
    double h = d;
    for (int m = 1; m <= 400; m++) {
        const int m2 = 2 * m;
        double aa = m * (b - m) * x / ((qam + m2) * (a + m2));
        d = 1.0 + aa * d;
        if (std::fabs(d) < TINY) d = TINY;
        c = 1.0 + aa / c;
        if (std::fabs(c) < TINY) c = TINY;
        d = 1.0 / d;
        h *= d * c;
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
        d = 1.0 + aa * d;
        if (std::fabs(d) < TINY) d = TINY;
        c = 1.0 + aa / c;
        if (std::fabs(c) < TINY) c = TINY;
        d = 1.0 / d;
        const double del = d * c;
        h *= del;
        if (std::fabs(del - 1.0) < EPS) break;
    }
    return h;
}
double incBeta(double a, double b, double x) {
    if (x <= 0.0) return 0.0;
    if (x >= 1.0) return 1.0;
    const double front = std::exp(std::lgamma(a + b) - std::lgamma(a) - std::lgamma(b) + a * std::log(x) + b * std::log(1.0 - x));
    return x < (a + 1.0) / (a + b + 2.0) ? front * betaCf(a, b, x) / a : 1.0 - front * betaCf(b, a, 1.0 - x) / b;
}
double betaPpf(double p, double a, double b) {
    if (p <= 0.0) return 0.0;
    if (p >= 1.0) return 1.0;
    double lo = 0.0, hi = 1.0;
    for (int i = 0; i < 100; i++) {
        const double mid = 0.5 * (lo + hi);
        (incBeta(a, b, mid) < p ? lo : hi) = mid;
    }
    return 0.5 * (lo + hi);
}

std::vector<float> withZero(const std::vector<double> &s) {
    std::vector<float> out;
    for (double v : s) out.push_back((float)v);
    out.push_back(0.f);
    return out;
}

} // namespace

double betaQuantile(double p, double a, double b) { return betaPpf(p, a, b); }

bool knownSchedule(const std::string &type) {
    return type == "simple" || type == "normal" || type == "sgm_uniform" || type == "karras" || type == "exponential" || type == "beta";
}

std::vector<float> scheduleSigmas(const std::string &type, int steps) {
    steps = std::max(1, steps);
    const std::vector<double> tab = table();
    const double sMin = tab.front(), sMax = tab.back();
    std::vector<double> s;
    if (type == "normal" || type == "sgm_uniform") {
        // timesteps evenly from timestep(sigma_max) to timestep(sigma_min); sgm_uniform leaves the last one out
        const double start = 1000.0 * sMax, end = 1000.0 * sMin;
        const bool sgm = type == "sgm_uniform";
        const int n = sgm ? steps + 1 : steps;
        for (int i = 0; i < steps; i++) {
            const double ts = n == 1 ? start : start + (end - start) * i / (n - 1);
            s.push_back(sigmaAt(ts / 1000.0));
        }
    } else if (type == "karras") {
        const double rho = 7.0, a = std::pow(sMax, 1.0 / rho), b = std::pow(sMin, 1.0 / rho);
        for (int i = 0; i < steps; i++) s.push_back(std::pow(a + (steps == 1 ? 0.0 : (double)i / (steps - 1)) * (b - a), rho));
    } else if (type == "exponential") {
        const double la = std::log(sMax), lb = std::log(sMin);
        for (int i = 0; i < steps; i++) s.push_back(std::exp(la + (steps == 1 ? 0.0 : (double)i / (steps - 1)) * (lb - la)));
    } else if (type == "beta") {
        // ComfyUI's beta_scheduler (alpha = beta = 0.6): the levels at beta.ppf(1 - i/steps) of the 999 – a level the
        // one before already took is moved one down, so every step has a size (ComfyUI drops it, which would leave
        // fewer steps than asked)
        int last = 1000;
        for (int i = 0; i < steps; i++) {
            int t = (int)std::lround(betaPpf(1.0 - (double)i / steps, 0.6, 0.6) * 999.0);
            // … and never so low that the steps after it have no level left (decision 565: they were all level 0)
            t = std::max(std::max(0, steps - 1 - i), std::min(t, last - 1));
            s.push_back(tab[(size_t)t]);
            last = t;
        }
    } else {
        // "simple" (and anything unknown): every 1000/steps-th of the levels from the top – the engine's own until now
        const double every = 1000.0 / steps;
        for (int k = 0; k < steps; k++) s.push_back(tab[(size_t)(999 - (int)(k * every))]);
    }
    return withZero(s);
}

std::vector<float> scheduleFrom(const std::string &type, int steps, float change) {
    steps = std::max(1, steps);
    if (!(change < 1.f)) return scheduleSigmas(type, steps);
    // (at most one step for each of the model's 1000 levels – decision 565)
    const int total = std::max(steps, std::min(1000, (int)(steps / std::max(change, 0.01f))));
    const std::vector<float> all = scheduleSigmas(type, total);
    return std::vector<float>(all.end() - (steps + 1), all.end());
}

} // namespace anima
