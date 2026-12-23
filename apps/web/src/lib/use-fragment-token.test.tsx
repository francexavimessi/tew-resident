import { act, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';

import { useFragmentToken } from './use-fragment-token';

function Probe() {
  const token = useFragmentToken('token');
  return <output>{token === undefined ? 'unknown' : (token ?? 'missing')}</output>;
}
const shown = () => screen.getByRole('status').textContent;

beforeEach(() => {
  window.history.replaceState(null, '', '/set-password');
});

describe('useFragmentToken', () => {
  it('reads the token and takes it out of the address bar and the history entry', () => {
    window.history.replaceState({ kept: 1 }, '', '/set-password?a=1#token=abc-_1');
    const entries = window.history.length;
    render(<Probe />);
    expect(shown()).toBe('abc-_1');
    expect(window.location.href).toMatch(/\/set-password\?a=1$/);
    expect(window.history.length).toBe(entries);
    expect(window.history.state).toEqual({ kept: 1 });
  });

  it('keeps it through renders and the double effects of Strict Mode', () => {
    window.history.replaceState(null, '', '/set-password#token=abc');
    const { rerender } = render(<Probe />, { wrapper: StrictMode });
    rerender(<Probe />);
    expect(shown()).toBe('abc');
  });

  it.each(['', '#', '#token=', '#other=1'])('is null without a token: "%s"', (hash) => {
    window.history.replaceState(null, '', `/set-password${hash}`);
    render(<Probe />);
    expect(shown()).toBe('missing');
  });

  it('is null after a reload: the token is kept nowhere', () => {
    window.history.replaceState(null, '', '/set-password#token=abc');
    render(<Probe />).unmount();
    render(<Probe />);
    expect(shown()).toBe('missing');
    expect(window.sessionStorage.length + window.localStorage.length).toBe(0);
  });

  it('takes the token of another link opened in the same tab', () => {
    render(<Probe />);
    act(() => {
      window.history.replaceState(null, '', '/set-password#token=second');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(shown()).toBe('second');
    expect(window.location.hash).toBe('');
  });

  it('is not known on the server', () => {
    expect(renderToString(<Probe />)).toContain('unknown');
  });
});
