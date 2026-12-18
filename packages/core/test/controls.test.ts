import { describe, expect, it } from 'vitest';
import { actionFor, bindingsFor, keyCode, normaliseBindings, normaliseSetup } from '../src/index.ts';

describe('control bindings', () => {
  it('defaults: Click up/down shift, left/right steer, Y/B shift and Z/A steer', () => {
    expect(actionFor({}, 'click:up')).toBe('up');
    expect(actionFor({}, 'click:down')).toBe('down');
    expect(actionFor({}, 'click:left')).toBe('turn-left');
    expect(actionFor({}, 'click:right')).toBe('turn-right');
    expect(actionFor({}, 'click:y')).toBe('up');
    expect(actionFor({}, 'click:b')).toBe('down');
    expect(actionFor({}, 'click:z')).toBe('turn-left');
    expect(actionFor({}, 'click:a')).toBe('turn-right');
    expect(actionFor({}, 'key:ArrowLeft')).toBe('turn-left');
    expect(actionFor({}, 'click:bit9')).toBeNull();
  });

  it('applies overrides, including turning a button off', () => {
    const o = { 'click:right': 'up', 'click:a': 'none' } as const;
    expect(actionFor(o, 'click:right')).toBe('up');
    expect(actionFor(o, 'click:a')).toBeNull();
    expect(bindingsFor(o, 'click').find(([k]) => k === 'click:right')?.[1]).toBe('up');
  });

  it('normalises keys and stored bindings', () => {
    expect(keyCode(' ')).toBe('Space');
    expect(keyCode('L')).toBe('l');
    expect(keyCode('ArrowUp')).toBe('ArrowUp');
    expect(
      normaliseBindings({ 'click:up': 'up', 'click:left': 'up', 'bad': 'up', 'key:q': 'explode', 'pad:7': 'lap' }),
    ).toEqual({ 'click:left': 'up', 'pad:7': 'lap' });
    expect(normaliseSetup({ controls: { 'click:y': 'lap' } }).controls).toEqual({ 'click:y': 'lap' });
    expect(normaliseSetup({}).controls).toEqual({});
  });
});
