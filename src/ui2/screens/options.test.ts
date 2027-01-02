import { expect, it } from 'vitest';
import { PAUSE_NAV } from './options';

it('ポーズの並びと data-id(resume/options/photo/quit)', () => {
  expect(PAUSE_NAV.map(([id]) => id)).toEqual(['resume', 'options', 'photo', 'quit']);
});
