import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildModelCatalog,
  classifyGeminiModel,
  extractGoogleGeminiModelsFromModelsDev,
  normalizePolicy,
} from '../src/services/aiPolicyService.js';
import {
  calculateCostUsd,
  getModelPricing,
  setDynamicPricingCatalog,
} from '../src/services/aiUsageService.js';

describe('AI Policy Catalog Sync, Dynamic Pricing & Fallback Chains', () => {
  it('filters only Google Gemini text/chat models from models.dev payload and classifies categories', () => {
    const sample = {
      google: {
        models: {
          'gemini-3.6-flash': {
            name: 'Gemini 3.6 Flash',
            status: 'active',
            cost: { input: 1.5, output: 7.5, cache_read: 0.15 },
            limit: { context: 1048576 },
            modalities: { output: ['text'] },
          },
          'gemini-3.1-flash-lite': {
            name: 'Gemini 3.1 Flash Lite',
            status: 'active',
            cost: { input: 0.25, output: 1.5, cache_read: 0.025 },
            limit: { context: 1048576 },
            modalities: { output: ['text'] },
          },
          'gemini-4-carbon': {
            name: 'Gemini 4 Carbon',
            status: 'active',
            cost: { input: 4, output: 20, cache_read: 0.2 },
            limit: { context: 1048576 },
            modalities: { output: ['text'] },
          },
          'gemini-2.5-flash': {
            name: 'Gemini 2.5 Flash',
            status: 'deprecated',
            cost: { input: 0.3, output: 2.5, cache_read: 0.03 },
            limit: { context: 1048576 },
            modalities: { output: ['text'] },
          },
          // Should be filtered out
          'gemini-3-pro-image': {
            name: 'Nano Banana Pro',
            status: 'active',
            cost: { input: 2, output: 12 },
            modalities: { output: ['text', 'image'] },
          },
          'gemini-embedding-001': {
            name: 'Gemini Embedding 001',
            status: 'active',
            cost: { input: 0.15, output: 0 },
            modalities: { output: ['text'] },
          },
          'gemini-3.1-flash-tts-preview': {
            name: 'Gemini 3.1 Flash TTS Preview',
            status: 'beta',
            cost: { input: 1, output: 20 },
            modalities: { output: ['audio'] },
          },
          'gemma-3-27b': {
            name: 'Gemma 3 27B',
            status: 'active',
            cost: { input: 0.1, output: 0.2 },
            modalities: { output: ['text'] },
          },
        },
      },
    };

    const extracted = extractGoogleGeminiModelsFromModelsDev(sample);
    const ids = extracted.map((m) => m.id).sort();
    assert.deepEqual(ids, [
      'gemini-2.5-flash',
      'gemini-3.1-flash-lite',
      'gemini-3.6-flash',
      'gemini-4-carbon',
    ]);
    assert.equal(classifyGeminiModel('gemini-3.1-flash-lite', 'active'), 'flash-lite');
    assert.equal(classifyGeminiModel('gemini-3.6-flash', 'active'), 'flash');
    assert.equal(classifyGeminiModel('gemini-4-carbon', 'active'), 'pro');
    assert.equal(classifyGeminiModel('gemini-2.5-flash', 'deprecated'), 'deprecated');
  });

  it('automatically prunes disabled models from fallback chains and promotes next model as default', () => {
    const policy = normalizePolicy({
      allowed_models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
      primary_fallback_chain: ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'],
      lite_fallback_chain: ['gemini-2.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
    });

    assert.deepEqual(policy.primary_fallback_chain, ['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
    assert.equal(policy.default_primary_model, 'gemini-3.8-flash');
    assert.deepEqual(policy.lite_fallback_chain, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
    assert.equal(policy.default_lite_model, 'gemini-3.5-flash-lite');

    // Catalog still retains unchecked models for historic/gateway pricing
    const catalog = buildModelCatalog(policy);
    const disabled = catalog.find((c) => c.id === 'gemini-3.6-flash');
    assert.ok(disabled);
    assert.equal(disabled.is_allowed, false);
  });

  it('uses dynamic pricing catalog cache and supports manual overrides for cost calculation', () => {
    setDynamicPricingCatalog([
      {
        id: 'gemini-3.8-flash',
        label: 'Gemini 3.8 Flash',
        input: 1.5,
        output: 7.5,
        cached: 0.15,
        manual_override: true,
        source: 'models.dev',
      },
      {
        id: 'gemini-4-neon',
        label: 'Gemini 4 Neon',
        input: 3.0,
        output: 15.0,
        cached: 0.15,
        manual_override: false,
        source: 'models.dev',
      },
    ]);

    const rate = getModelPricing('gemini-3.8-flash');
    assert.equal(rate.input, 1.5);
    assert.equal(rate.output, 7.5);
    assert.equal(rate.manual_override, true);

    const cost = calculateCostUsd('gemini-4-neon', {
      prompt_tokens: 1_000_000,
      cached_tokens: 0,
      output_tokens: 100_000,
      thoughts_tokens: 0,
    });
    // 1M * $3 + 0.1M * $15 = $4.50
    assert.equal(cost, 4.5);

    // Reset cache after test
    setDynamicPricingCatalog([]);
  });
});
