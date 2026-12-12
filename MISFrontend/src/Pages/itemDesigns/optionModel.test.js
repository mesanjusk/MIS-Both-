import { describe, expect, it } from 'vitest';
import { PRESETS, emptyOption, fromView, optionProblems, priceText, toPayload } from './optionModel';

describe('option model', () => {
  it('a preset is ready to save once it has products', () => {
    const o = emptyOption(PRESETS[0]);
    expect(optionProblems(o)).toEqual(['Choose at least one product.']);
    expect(optionProblems({ ...o, scope: 'all' })).toEqual([]);
  });

  it('round-trips staff-only production details', () => {
    const v = { optionUuid: 'o', name: 'Frame', scope: 'all', choices: [{ choiceUuid: 'c', label: 'Wooden', priceType: 'per_running_ft', amount: 20,
      production: { executionMode: 'vendor', vendorUuid: 'v1', costType: 'per_running_ft', costAmount: 12 } }] };
    const p = toPayload(fromView(v));
    expect(p.choices[0].production).toEqual({ executionMode: 'vendor', serviceItemUuid: '', vendorUuid: 'v1', costType: 'per_running_ft', costAmount: 12 });
  });

  it('flags duplicate choice names and two defaults', () => {
    const o = { ...emptyOption(PRESETS[0]), scope: 'all' };
    o.choices = [{ ...o.choices[0] }, { ...o.choices[0], choiceUuid: 'x' }];
    expect(optionProblems(o).join(' ')).toMatch(/both called.*Only one choice/);
  });

  it('describes prices plainly', () => {
    expect(priceText({ priceType: 'per_running_ft', amount: 20 })).toBe('+₹20 per running ft');
    expect(priceText({ priceType: 'none' })).toBe('No extra charge');
  });
});
