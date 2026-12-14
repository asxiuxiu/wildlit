import { expect, test, vi } from 'vitest';
import { createUpdateFlow, type Mode } from '../src/updateFlow';

function fixture(mode: Mode = 'manual') {
  const hooks = {
    check: vi.fn(async () => '1.2.3'),
    download: vi.fn(async () => ['update.exe']),
    confirm: vi.fn(async () => true),
    verify: vi.fn(async (_file: string) => {}),
    backup: vi.fn(async () => {}),
    persist: vi.fn(),
    install: vi.fn(),
  };
  return { ...createUpdateFlow(mode, hooks), hooks };
}

test('notify never downloads, auto never installs, install rechecks after backup', async () => {
  const { state, run, hooks } = fixture();
  await run('notify');
  expect(hooks.persist).toHaveBeenCalledWith('notify');
  expect(state.phase).toBe('available');
  expect(hooks.download).not.toHaveBeenCalled();
  await Promise.all([run('auto'), run('download')]);
  expect(hooks.download).toHaveBeenCalledTimes(1);
  expect(state.phase).toBe('ready');
  expect(hooks.install).not.toHaveBeenCalled();
  hooks.confirm.mockResolvedValueOnce(false);
  await run('install');
  expect(hooks.backup).not.toHaveBeenCalled();
  expect(state.phase).toBe('ready');
  await Promise.all([run('install'), run('install')]);
  expect(hooks.backup).toHaveBeenCalledTimes(1);
  expect(hooks.verify).toHaveBeenCalledTimes(2);
  expect(hooks.install).toHaveBeenCalledTimes(1);
  expect(hooks.verify.mock.invocationCallOrder[1]).toBeGreaterThan(hooks.backup.mock.invocationCallOrder[0]!);
});

test.each(['download', 'verify', 'backup', 'tampered'] as const)('refuses installation after %s failure', async step => {
  const { run, hooks, state } = fixture('auto');
  if (step === 'tampered') hooks.verify.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
  else hooks[step].mockRejectedValueOnce(new Error());
  await run('check');
  await run('install');
  await run('install');
  expect(state.phase).toBe('error');
  expect(hooks.install).not.toHaveBeenCalled();
  await run('check');
  expect(state.phase).toBe('ready');
});
