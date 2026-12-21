// Noise schedules for Anima Turbo (decision 541, owner: "some models have a recommended schedule type"): the ones
// ComfyUI offers for a flow model with shift 3 – simple (the engine's own until now), normal, sgm_uniform, karras,
// exponential and beta – worked out as ComfyUI does. No other part of the engine is needed: tested on a computer by
// host-test/schedule_test.cpp.
#pragma once
#include <string>
#include <vector>

namespace anima {

/** Whether `type` is one of the schedules (an unknown one is drawn with "simple"). */
bool knownSchedule(const std::string &type);
/** The noise levels of `steps` steps on that schedule, falling from 1, then 0: always steps + 1 values. */
std::vector<float> scheduleSigmas(const std::string &type, int steps);
/**
 * A picture started from a picture, `change` of the way (0..1): as ComfyUI's KSampler with denoise – the last steps of
 * a schedule of steps / change steps. change 1 (or more) is scheduleSigmas(type, steps).
 */
std::vector<float> scheduleFrom(const std::string &type, int steps, float change);
/** The beta distribution's quantile (scipy's beta.ppf), which the beta schedule uses. */
double betaQuantile(double p, double a, double b);

} // namespace anima
