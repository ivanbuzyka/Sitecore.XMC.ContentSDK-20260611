export const faultModes = ['healthy', 'layout-500', 'graphql-500', 'graphql-delay'] as const;
export type FaultMode = (typeof faultModes)[number];
export type FaultSchedule = {
  mode: FaultMode;
  startsAt: number | null;
  endsAt: number | null;
  delayMs: number;
};
export type FaultPhase = 'disabled' | 'scheduled' | 'active' | 'finished';
export type FaultState = {
  phase: FaultPhase;
  mode: FaultMode;
  configuredMode: FaultMode;
  startsAt: string | null;
  endsAt: string | null;
  delayMs: number;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFaultMode(value: string): value is FaultMode {
  return faultModes.some((candidate) => candidate === value);
}

function integerSetting(value: string | undefined, fallback: number, max: number, name: string): number {
  const text = value?.trim();
  if (!text) return fallback;
  if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > max) {
    throw new Error(`${name} must be an integer from 1 to ${max}`);
  }
  return Number(text);
}

export function readSchedule(env: NodeJS.ProcessEnv): FaultSchedule {
  const mode = env.EDGE_TEST_PROXY_FAULT_MODE?.trim() || 'healthy';
  if (!isFaultMode(mode)) {
    throw new Error('EDGE_TEST_PROXY_FAULT_MODE must be healthy, layout-500, graphql-500, or graphql-delay');
  }
  const duration = integerSetting(
    env.EDGE_TEST_PROXY_FAULT_DURATION_MINUTES, 10, 1440, 'EDGE_TEST_PROXY_FAULT_DURATION_MINUTES',
  );
  const delayMs = integerSetting(env.EDGE_TEST_PROXY_FAULT_DELAY_MS, 10000, 45000, 'EDGE_TEST_PROXY_FAULT_DELAY_MS');
  if (mode === 'healthy') return { mode, startsAt: null, endsAt: null, delayMs: 0 };

  const start = env.EDGE_TEST_PROXY_FAULT_START?.trim() || '';
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?Z$/.exec(start);
  if (!match) {
    throw new Error('EDGE_TEST_PROXY_FAULT_START must be a UTC ISO timestamp ending in Z');
  }
  const normalized = `${match[1]}:${match[2] || '00'}.${(match[3] || '').padEnd(3, '0')}Z`;
  const startsAt = Date.parse(normalized);
  if (!Number.isFinite(startsAt) || new Date(startsAt).toISOString() !== normalized) {
    throw new Error('EDGE_TEST_PROXY_FAULT_START must be a valid UTC date and time');
  }
  return {
    mode,
    startsAt,
    endsAt: startsAt + duration * 60000,
    delayMs: mode === 'graphql-delay' ? delayMs : 0,
  };
}

export function getFaultState(schedule: FaultSchedule, now: number, enabled = true): FaultState {
  let phase: FaultPhase;
  if (!enabled || schedule.mode === 'healthy' || schedule.startsAt === null || schedule.endsAt === null) {
    phase = 'disabled';
  } else if (now < schedule.startsAt) {
    phase = 'scheduled';
  } else if (now >= schedule.endsAt) {
    phase = 'finished';
  } else {
    phase = 'active';
  }
  return {
    phase,
    mode: phase === 'active' ? schedule.mode : 'healthy',
    configuredMode: schedule.mode,
    startsAt: schedule.startsAt === null ? null : new Date(schedule.startsAt).toISOString(),
    endsAt: schedule.endsAt === null ? null : new Date(schedule.endsAt).toISOString(),
    delayMs: phase === 'active' ? schedule.delayMs : 0,
  };
}
