// Decision 541: Anima Turbo's noise schedules, on a computer – built alone (schedule.cpp needs nothing else):
//   g++ -std=c++17 -O1 -o /tmp/schedule_test host-test/schedule_test.cpp schedule.cpp && /tmp/schedule_test
#include "../schedule.h"

#include <cmath>
#include <cstdio>

static int fails = 0;
#define CHECK(c, ...)                         \
    do {                                      \
        if (!(c)) {                           \
            fprintf(stderr, "FAIL: ");        \
            fprintf(stderr, __VA_ARGS__);     \
            fprintf(stderr, "\n");            \
            fails++;                          \
        }                                     \
    } while (0)

static double sig(double t) { return 3.0 * t / (1.0 + 2.0 * t); }

int main() {
    const char *types[] = {"simple", "normal", "sgm_uniform", "karras", "exponential", "beta"};
    for (const char *ty : types) {
        CHECK(anima::knownSchedule(ty), "%s is known", ty);
        for (int n : {1, 2, 4, 8, 13, 20, 32}) {
            auto s = anima::scheduleSigmas(ty, n);
            CHECK((int)s.size() == n + 1, "%s %d: %zu levels", ty, n, s.size());
            CHECK(std::fabs(s[0] - 1.f) < 1e-5, "%s %d starts at 1 (%f)", ty, n, s[0]);
            CHECK(s[(size_t)n] == 0.f, "%s %d ends at 0", ty, n);
            for (int i = 1; i <= n; i++) CHECK(s[(size_t)i] < s[(size_t)i - 1], "%s %d falls at %d", ty, n, i);
            CHECK(n == 1 || s[(size_t)n - 1] > 0.f, "%s %d: the last step before 0 has noise", ty, n);
        }
    }
    CHECK(!anima::knownSchedule("ddim_uniform"), "an unknown one is not known");
    CHECK(anima::scheduleSigmas("nope", 8) == anima::scheduleSigmas("simple", 8), "an unknown one is simple");
    // simple: every 1000/steps-th level from the top (the engine's own before)
    {
        auto s = anima::scheduleSigmas("simple", 8);
        for (int k = 0; k < 8; k++) CHECK(std::fabs(s[(size_t)k] - sig((1000 - (int)(k * 125.0)) / 1000.0)) < 1e-6, "simple %d", k);
    }
    // normal: timesteps evenly from 1000 to 1000 sigma_min; sgm_uniform: the same over steps + 1, the last left out
    {
        const double smin = sig(0.001), end = 1000.0 * smin;
        auto n = anima::scheduleSigmas("normal", 4), g = anima::scheduleSigmas("sgm_uniform", 4);
        for (int i = 0; i < 4; i++) {
            CHECK(std::fabs(n[(size_t)i] - sig((1000.0 + (end - 1000.0) * i / 3) / 1000.0)) < 1e-6, "normal %d", i);
            CHECK(std::fabs(g[(size_t)i] - sig((1000.0 + (end - 1000.0) * i / 4) / 1000.0)) < 1e-6, "sgm_uniform %d", i);
        }
        CHECK(std::fabs(n[3] - sig(smin)) < 1e-6, "normal ends at sigma(sigma_min): timestep is 1000 sigma, not the inverse (ComfyUI)");
    }
    // karras: rho 7 between sigma_min and 1; exponential: even in log
    {
        const double smin = sig(0.001);
        auto k = anima::scheduleSigmas("karras", 5), e = anima::scheduleSigmas("exponential", 5);
        const double a = 1.0, b = std::pow(smin, 1.0 / 7);
        CHECK(std::fabs(k[2] - std::pow(a + 0.5 * (b - a), 7)) < 1e-6, "karras middle %f", k[2]);
        CHECK(std::fabs(k[4] - smin) < 1e-6, "karras ends at sigma_min");
        CHECK(std::fabs(e[2] - std::exp(0.5 * std::log(smin))) < 1e-6, "exponential middle %f", e[2]);
    }
    // the beta quantile against ones known in closed form: uniform, x², arcsine
    for (double p : {0.1, 0.25, 0.5, 0.8, 0.97}) {
        CHECK(std::fabs(anima::betaQuantile(p, 1, 1) - p) < 1e-9, "beta(1,1) at %f", p);
        CHECK(std::fabs(anima::betaQuantile(p, 2, 1) - std::sqrt(p)) < 1e-9, "beta(2,1) at %f", p);
        const double s = std::sin(M_PI * p / 2);
        CHECK(std::fabs(anima::betaQuantile(p, 0.5, 0.5) - s * s) < 1e-7, "beta(.5,.5) at %f", p);
        CHECK(std::fabs(anima::betaQuantile(p, 0.6, 0.6) + anima::betaQuantile(1 - p, 0.6, 0.6) - 1) < 1e-9, "beta(.6,.6) is symmetric at %f", p);
    }
    // beta, 4 steps: the levels at ppf(1, .75, .5, .25) of the 999 (ppf(.5) = .5 → level 500 when rounded)
    {
        auto b = anima::scheduleSigmas("beta", 4);
        CHECK(std::fabs(b[2] - sig(501 / 1000.0)) < 1e-6, "beta middle is level 500 (%f)", b[2]);
    }
    // from a picture: the last steps + 1 of a schedule of steps / change steps, as KSampler with denoise
    {
        auto full = anima::scheduleSigmas("karras", 16), part = anima::scheduleFrom("karras", 8, 0.5f);
        CHECK(part.size() == 9, "from a picture: 9 levels");
        for (int i = 0; i < 9; i++) CHECK(part[(size_t)i] == full[(size_t)i + 8], "from a picture %d", i);
        CHECK(anima::scheduleFrom("beta", 8, 1.f) == anima::scheduleSigmas("beta", 8), "change 1 is the whole schedule");
        CHECK(anima::scheduleFrom("normal", 6, 0.85f).size() == 7, "change 0.85: 7 levels");
    }
    // decision 565: a small change of a picture takes the low end of a long schedule: every step still has a size (two alike
    // made DPM++ 2M and ER-SDE divide by nothing – a black picture)
    for (const char *ty : types)
        for (int n : {1, 8, 20, 28, 32})
            for (float ch : {0.01f, 0.05f, 0.1f, 0.15f, 0.3f, 0.6f, 0.95f}) {
                auto s = anima::scheduleFrom(ty, n, ch);
                CHECK((int)s.size() == n + 1, "%s %d at %.2f: %zu levels", ty, n, ch, s.size());
                for (int i = 1; i <= n; i++) CHECK(s[(size_t)i] < s[(size_t)i - 1], "%s %d at %.2f falls at %d", ty, n, ch, i);
            }
    if (fails) {
        fprintf(stderr, "%d failed\n", fails);
        return 1;
    }
    printf("schedule tests passed\n");
    return 0;
}
