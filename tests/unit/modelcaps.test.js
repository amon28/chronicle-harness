import { describe, it, expect } from 'vitest';
import { modelAbilities } from '../../src/modelcaps.js';

describe('each model says what it can do', () => {
  it('OpenRouter: images, tools, reasoning and limits per model', () => {
    const vision = modelAbilities({ id: 'x/vl', architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools', 'reasoning'], context_length: 128000, top_provider: { context_length: 65536, max_completion_tokens: 8192 } }, { vision: false, tools: false });
    expect(vision).toMatchObject({ tools: true, vision: true, reasoning: true, context: 65536, output: 8192 });
    const plain = modelAbilities({ id: 'y/txt', architecture: { input_modalities: ['text'] }, supported_parameters: ['temperature'], context_length: 32000 }, { vision: true, tools: true });
    expect(plain).toMatchObject({ tools: false, vision: false, reasoning: false, context: 32000 });
  });
  it('Mistral-style and models.dev-style fields', () => {
    expect(modelAbilities({ capabilities: { vision: true, function_calling: false } }, {})).toMatchObject({ vision: true, tools: false });
    expect(modelAbilities({ modalities: { input: ['text', 'image'] }, capabilities: { tools: { supported: true }, reasoning: { supported: true } }, limit: { context: 200000, output: 64000 } }, {})).toMatchObject({ tools: true, vision: true, reasoning: true, context: 200000, output: 64000 });
  });
  it('a model with nothing to say: the provider switches decide, and the name is never used', () => {
    expect(modelAbilities({ id: 'gpt-4o-vision-tools-thinking' }, { vision: false, tools: false, context: 0 })).toMatchObject({ tools: false, vision: false, reasoning: false, context: 32768, output: undefined });
    expect(modelAbilities({ id: 'm' }, { vision: true, context: 100000 })).toMatchObject({ tools: true, vision: true, context: 100000 });
  });
});

describe('the context typed for an endpoint (decision 500)', () => {
  it('beats the model list, and an empty field lets the model list say it', async () => {
    const { ownContext } = await import('../../src/modelcaps.js');
    const listed = { id: 'local-pc', max_model_len: 32768 };
    // typed 60000: it is used, whatever the server lists
    expect(modelAbilities(listed, { context: 60000, contextSet: true }).context).toBe(60000);
    // left empty (saved as 32768, not set): the server's figure
    expect(modelAbilities({ id: 'or/x', context_length: 200000 }, { context: 32768, contextSet: false }).context).toBe(200000);
    expect(modelAbilities({ id: 'bare' }, { context: 32768, contextSet: false }).context).toBe(32768);
    // saved before 500 (no flag): any number but the old default was typed
    expect(ownContext({ context: 60000 })).toBe(60000);
    expect(ownContext({ context: 32768 })).toBe(0);
    expect(ownContext({})).toBe(0);
    expect(modelAbilities(listed, { context: 60000 }).context).toBe(60000);
    expect(modelAbilities({ id: 'or/y', context_length: 128000 }, { context: 32768 }).context).toBe(128000);
  });
});

describe('kept and cached models take the typed context (decision 502)', () => {
  it('every model of an endpoint with a typed context, not others', async () => {
    const { withOwnContext } = await import('../../src/modelcaps.js');
    const models = [
      { id: 'pvL:local-pc', source: 'custom', providerId: 'pvL', limit: { context: 32768, output: 4096 } },
      { id: 'pvO:x', source: 'custom', providerId: 'pvO', limit: { context: 200000 } },
      { id: 'glm-5.3', limit: { context: 200000 } },
    ];
    const out = withOwnContext(models, [{ id: 'pvL', context: 60000, contextSet: true }, { id: 'pvO', context: 32768, contextSet: false }]);
    expect(out[0].limit).toEqual({ context: 60000, output: 4096 });
    expect(out[1]).toBe(models[1]);
    expect(out[2]).toBe(models[2]);
    expect(models[0].limit.context).toBe(32768); // not changed in place
  });
});

describe('the endpoint switches on kept models (decision 507)', () => {
  it('follow Tools / Vision where the switches decided them; a listed ability stays', async () => {
    const { withOwnContext, modelAbilities } = await import('../../src/modelcaps.js');
    expect(modelAbilities({ id: 'a' }, { tools: true }).switches).toEqual({ tools: true, vision: true });
    expect(modelAbilities({ id: 'b', supported_parameters: ['tools'], architecture: { input_modalities: ['text'] } }, {}).switches).toEqual({ tools: false, vision: false });
    const models = [
      { id: 'pv:a', source: 'custom', providerId: 'pv', capabilities: { tools: { supported: true } }, modalities: { input: ['text'] }, switches: { tools: true, vision: true } },
      { id: 'pv:b', source: 'custom', providerId: 'pv', capabilities: { tools: { supported: true } }, modalities: { input: ['text'] }, switches: { tools: false, vision: false } },
    ];
    const out = withOwnContext(models, [{ id: 'pv', tools: false, vision: true }]);
    expect(out[0].capabilities.tools.supported).toBe(false);
    expect(out[0].modalities.input).toContain('image/png');
    expect(out[1]).toBe(models[1]);
  });
});
