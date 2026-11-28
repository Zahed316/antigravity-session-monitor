import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { MonitorService, type MonitorServiceDeps } from '../src/monitorService.ts';
import { QuotaAlertService } from '../src/accounts/quotaAlertService.ts';
import type { QuotaAlertEvent } from '../src/accounts/quotaAlertService.ts';
import type {
  CallUsagePoint,
  MonitorConfig,
  MonitorState,
  QuotaSnapshot,
  RawConversationSummary,
  RpcTrajectorySummary,
  ScopeMode,
} from '../src/types.ts';
import { DEFAULT_CONFIG } from '../src/types.ts';
import type { HubEndpoint } from '../src/rpc/hubDiscovery.ts';

function createMockSummary(overrides: Partial<RawConversationSummary> = {}): RawConversationSummary {
  return {
    conversationId: 'conv-1',
    title: 'Test Session',
    preview: 'Testing...',
    stepCount: 5,
    lastModifiedTime: 1000,
    lastUserInputTime: 1000,
    workspaceUris: ['file:///workspace/project'],
    status: 'CASCADE_RUN_STATUS_IDLE',
    parentConversationId: '',
    nestingDepth: 0,
    agentName: '',
    subagentRole: '',
    killed: false,
    notFullyIdle: false,
    ...overrides,
  };
}

function createMockQuota(status: 'online' | 'offline' = 'online'): QuotaSnapshot {
  return {
    status,
    source: 'summary',
    pools: {
      gemini: {
        key: 'gemini',
        displayName: 'Gemini',
        fiveHour: {
          window: '5h',
          remainingPct: 85,
          remainingFraction: 0.85,
          resetTime: '2026-11-14T05:00:00Z',
          isReady: true,
          isExhausted: false,
        },
        weekly: null,
      },
      nonGoogle: {
        key: 'nonGoogle',
        displayName: 'Non-Google',
        fiveHour: {
          window: '5h',
          remainingPct: 90,
          remainingFraction: 0.9,
          resetTime: '2026-11-14T05:00:00Z',
          isReady: true,
          isExhausted: false,
        },
        weekly: null,
      },
    },
    fetchedAt: Date.now(),
  };
}

describe('MonitorService Orchestrator', () => {
  it('1. Refreshes quota + trajectories once per cycle, and calls fetchGeneratorMetadata ONLY for active, pinned, selected, and running workspace sessions', async () => {
    // 5 sessions:
    // s-active: workspace, idle, newest (active)
    // s-pinned: pinned session
    // s-selected: selected for panel inspection
    // s-running: workspace, running, with child subagent-running and subagent-idle
    // s-historical: workspace, idle, older
    // s-other: other workspace, idle

    const summaries: RawConversationSummary[] = [
      createMockSummary({
        conversationId: 's-active',
        title: 'Active Session',
        lastModifiedTime: 5000,
        stepCount: 10,
      }),
      createMockSummary({
        conversationId: 's-pinned',
        title: 'Pinned Session',
        lastModifiedTime: 2000,
        stepCount: 8,
      }),
      createMockSummary({
        conversationId: 's-selected',
        title: 'Selected Session',
        lastModifiedTime: 3000,
        stepCount: 12,
      }),
      createMockSummary({
        conversationId: 's-running',
        title: 'Running Session',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        lastModifiedTime: 4000,
        stepCount: 15,
      }),
      createMockSummary({
        conversationId: 's-killed-running',
        title: 'Killed Running Session',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        killed: true,
        lastModifiedTime: 4020,
        stepCount: 8,
      }),
      createMockSummary({
        conversationId: 'subagent-running',
        parentConversationId: 's-running',
        nestingDepth: 1,
        title: 'Running Subagent',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        lastModifiedTime: 4100,
        stepCount: 4,
      }),
      createMockSummary({
        conversationId: 'subagent-killed-running',
        parentConversationId: 's-running',
        nestingDepth: 1,
        title: 'Killed Running Subagent',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        killed: true,
        lastModifiedTime: 4050,
        stepCount: 2,
      }),
      createMockSummary({
        conversationId: 'subagent-idle',
        parentConversationId: 's-running',
        nestingDepth: 1,
        title: 'Idle Subagent',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: 3900,
        stepCount: 3,
      }),
      createMockSummary({
        conversationId: 's-historical',
        title: 'Historical Idle Session',
        lastModifiedTime: 1000,
        stepCount: 20,
      }),
      createMockSummary({
        conversationId: 's-other',
        title: 'Other Workspace Idle Session',
        workspaceUris: ['file:///workspace/other'],
        lastModifiedTime: 6000,
        stepCount: 25,
      }),
    ];

    const localCalls = new Map<string, CallUsagePoint[]>();
    for (const s of summaries) {
      localCalls.set(s.conversationId, [
        {
          idx: 0,
          stepIndices: [0],
          model: 'gemini-1.5-pro',
          fresh: 1000,
          cacheRead: 500,
          output: 200,
          thinking: 50,
          response: 150,
          effectiveContext: 1500,
          contextLimit: 256000,
          startStepIndex: null,
          isCompacted: false,
          compactedFromStep: null,
          source: 'sqlite',
        },
      ]);
    }

    const mockLocalReader: any = {
      read: async () => ({
        summaries,
        callsById: localCalls,
        lastConversationId: null,
      }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };

    const quotaCalls: HubEndpoint[] = [];
    const trajectoryCalls: any[] = [];
    const generatorCalls: Array<{ cascadeId: string; stepCount: number }> = [];

    const candidate1: HubEndpoint = { port: 41001, csrfToken: 'tok1', host: '127.0.0.1', source: 'exports' };
    const candidate2: HubEndpoint = { port: 41002, csrfToken: 'tok2', host: '127.0.0.1', source: 'process' };

    const mockHubClient: any = {
      fetchQuota: async (ep: HubEndpoint) => {
        quotaCalls.push(ep);
        return createMockQuota('online');
      },
      fetchTrajectories: async (candidates: HubEndpoint | HubEndpoint[]) => {
        trajectoryCalls.push(candidates);
        // Review Focus #1: candidate 1 returns empty, candidate 2 returns populated map
        const map = new Map<string, RpcTrajectorySummary>();
        map.set('s-running', {
          cascadeId: 's-running',
          stepCount: 15,
          status: 'CASCADE_RUN_STATUS_RUNNING',
          trajectoryType: 'CORTEX_TRAJECTORY_TYPE_CASCADE',
          workspaces: [{ workspaceFolderAbsoluteUri: 'file:///workspace/project' }],
        });
        return map;
      },
      fetchGeneratorMetadata: async (_ep: HubEndpoint, cascadeId: string, stepCount: number) => {
        generatorCalls.push({ cascadeId, stepCount });
        return [];
      },
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [candidate1, candidate2],
      workspacePaths: ['/workspace/project'],
      config: { ...DEFAULT_CONFIG },
      pinnedSessionId: 's-pinned',
    });

    service.selectForPanel('s-selected');

    await service.refreshNow();

    // Verify quota & trajectories polling: quota polls on its own cadence, trajectories with telemetry
    assert.strictEqual(quotaCalls.length, 0, 'telemetry refresh does not poll quota');
    assert.strictEqual(trajectoryCalls.length, 1, 'fetchTrajectories called once');
    await service.refreshQuotaNow();
    assert.deepStrictEqual(
      quotaCalls.map((ep) => ep.port),
      [candidate1.port, candidate2.port],
      'refreshQuotaNow polls every candidate hub once to rank freshness',
    );

    // Verify selective fetchGeneratorMetadata
    const polledIds = new Set(generatorCalls.map((g) => g.cascadeId));

    assert.ok(polledIds.has('s-pinned'), 'pinned session polled');
    assert.ok(polledIds.has('s-selected'), 'selected session polled');
    assert.ok(polledIds.has('s-running'), 'running workspace session polled');
    assert.ok(polledIds.has('subagent-running'), 'running subagent polled');

    // NEVER poll idle historical sessions or killed sessions
    assert.ok(!polledIds.has('s-historical'), 'historical idle session NOT polled');
    assert.ok(!polledIds.has('s-other'), 'other workspace idle session NOT polled');
    assert.ok(!polledIds.has('subagent-idle'), 'idle subagent NOT polled');
    assert.ok(!polledIds.has('s-killed-running'), 'killed workspace session NOT polled');
    assert.ok(!polledIds.has('subagent-killed-running'), 'killed subagent NOT polled');

    service.dispose();
  });

  it('2. Pinning vs Panel Inspection: selectForPanel updates selectedSessionId without changing pinnedSessionId or active auto-tracking; pin/unpin toggles and persists', async () => {
    const s1 = createMockSummary({ conversationId: 's1', title: 'Session 1', lastModifiedTime: 1000 });
    const s2 = createMockSummary({ conversationId: 's2', title: 'Session 2', lastModifiedTime: 2000 });

    const localCalls = new Map<string, CallUsagePoint[]>();
    localCalls.set('s1', []);
    localCalls.set('s2', []);

    const mockLocalReader: any = {
      read: async () => ({
        summaries: [s1, s2],
        callsById: localCalls,
        lastConversationId: null,
      }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };

    const mockHubClient: any = {
      fetchQuota: async () => createMockQuota('offline'),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };

    const persistedPinned: Array<string | null> = [];

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [],
      workspacePaths: ['/workspace/project'],
      config: { ...DEFAULT_CONFIG },
      pinnedSessionId: null,
      onPersistPinnedId: async (id) => {
        persistedPinned.push(id);
      },
    });

    await service.refreshNow();

    const state1 = service.getState();
    assert.strictEqual(state1.activeSession?.id, 's2', 'Auto-tracks newest session s2');
    assert.strictEqual(state1.pinnedSessionId, null, 'No session pinned');

    // Select s1 for Bottom Panel inspection
    service.selectForPanel('s1');

    const state2 = service.getState();
    assert.strictEqual(state2.selectedSessionId, 's1', 'selectedSessionId is s1');
    assert.strictEqual(state2.selectedSession?.id, 's1', 'selectedSession node is s1');
    assert.strictEqual(state2.pinnedSessionId, null, 'pinnedSessionId remains null');
    assert.strictEqual(state2.activeSession?.id, 's2', 'activeSession auto-tracking STILL s2!');
    assert.strictEqual(persistedPinned.length, 0, 'onPersistPinnedId was NOT called');

    // Pin s1
    await service.pinSession('s1');

    const state3 = service.getState();
    assert.strictEqual(state3.pinnedSessionId, 's1', 'pinnedSessionId is now s1');
    assert.strictEqual(state3.activeSession?.id, 's1', 'activeSession pinned to s1');
    assert.strictEqual(state3.selectedSessionId, 's1', 'selectedSessionId set to s1');
    assert.deepStrictEqual(persistedPinned, ['s1'], 'persisted s1');

    // Unpin
    await service.unpinSession();

    const state4 = service.getState();
    assert.strictEqual(state4.pinnedSessionId, null, 'pinnedSessionId cleared to null');
    assert.strictEqual(state4.activeSession?.id, 's2', 'Restores Auto tracking to s2');
    assert.deepStrictEqual(persistedPinned, ['s1', null], 'persisted null');

    service.dispose();
  });

  it('3. Focus cadence (10s focused -> 30s unfocused), serialized inFlight coalescing, and clean disposal', async () => {
    const QUOTA_INTERVAL_MS = 45_000;
    const quotaMs = new Set([QUOTA_INTERVAL_MS, QUOTA_INTERVAL_MS * DEFAULT_CONFIG.quotaUnfocusedMultiplier]);
    let timerInterval: number | null = null;
    let timerIdCounter = 1;
    const liveTimers = new Set<number>();

    const fakeTimers = {
      setTimeout: (fn: any, ms?: number) => setTimeout(fn, ms),
      clearTimeout: (id: any) => clearTimeout(id),
      setInterval: (_fn: any, ms?: number) => {
        // Quota polls on its own timer; label the telemetry timer by its distinct cadence.
        if (!quotaMs.has(ms as number)) {
          timerInterval = ms ?? null;
        }
        const id = timerIdCounter++;
        liveTimers.add(id);
        return id as any;
      },
      clearInterval: (id: any) => {
        liveTimers.delete(id);
      },
    };

    let watchClosed = false;
    const fakeWatchFactory = () => ({
      close: () => {
        watchClosed = true;
      },
    });

    let readCallCount = 0;
    let blockRead = false;
    let releaseRead: (() => void) | null = null;

    const mockLocalReader: any = {
      read: async () => {
        readCallCount++;
        if (blockRead) {
          await new Promise<void>((res) => {
            releaseRead = res;
          });
        }
        return {
          summaries: [],
          callsById: new Map(),
          lastConversationId: null,
        };
      },
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };

    const mockHubClient: any = {
      fetchQuota: async () => createMockQuota('offline'),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [],
      workspacePaths: ['/workspace/project'],
      config: {
        ...DEFAULT_CONFIG,
        refreshIntervalMs: 10_000,
        unfocusedRefreshIntervalMs: 30_000,
        quotaRefreshIntervalMs: QUOTA_INTERVAL_MS,
      },
      timerFactory: fakeTimers,
      watchFactory: fakeWatchFactory,
    });

    await service.start();

    // 1. Initial cadence when window is focused: 10s
    assert.strictEqual(timerInterval, 10_000, 'Polling cadence is 10s when focused');

    // 2. Unfocused switch to 30s
    service.setWindowFocused(false);
    assert.strictEqual(timerInterval, 30_000, 'Polling cadence switches to 30s when unfocused');

    // 3. Focused switch back to 10s
    service.setWindowFocused(true);
    assert.strictEqual(timerInterval, 10_000, 'Polling cadence returns to 10s when focused');

    // 4. InFlight coalescing: concurrent refreshes coalesce into one subsequent run
    blockRead = true;

    // Start inFlight run
    const p1 = service.refreshNow();
    // Fire concurrent requests
    const p2 = service.refreshNow();
    const p3 = service.refreshNow();

    // During inFlight, readCallCount should be 2 (1 from start(), 1 from p1)
    assert.strictEqual(readCallCount, 2, 'Only 1 new read running concurrently');

    // Finish inFlight run
    blockRead = false;
    if (releaseRead) {
      (releaseRead as () => void)();
    }
    await Promise.all([p1, p2, p3]);

    // Total read count should be at most 3 (initial start + p1 + coalesced follow-up)
    assert.strictEqual(readCallCount, 3, 'Concurrent calls coalesced into single follow-up read');

    // 5. Clean disposal: every timer still live must have been cleared by id
    assert.strictEqual(liveTimers.size, 2, 'telemetry + quota timers live before dispose');
    const liveIdsBeforeDispose = [...liveTimers];
    service.dispose();
    assert.deepStrictEqual(
      liveIdsBeforeDispose.filter((id) => liveTimers.has(id)),
      [],
      'Polling and quota timers cleared on dispose',
    );
    assert.strictEqual(watchClosed, true, 'Watchers closed on dispose');
  });

  it('4. Quota polls on its own cadence (focused, multiplied unfocused, paused at multiplier 0)', async () => {
    // Cadence values are all distinct so the active timer can be identified by its
    // interval, not by registration order (updateConfig re-registers only quota).
    // Fully fake: no real handle is ever created, so the test process can exit.
    const active = new Map<number, { ms: number | undefined; fn: () => void }>();
    const pendingTimeouts = new Map<number, () => void>();
    let nextId = 1;

    const fakeTimers = {
      setTimeout: (fn: any, _ms?: number) => {
        const id = nextId++;
        pendingTimeouts.set(id, fn);
        return id as any;
      },
      clearTimeout: (id: any) => {
        pendingTimeouts.delete(id);
      },
      setInterval: (fn: any, ms?: number) => {
        const id = nextId++;
        active.set(id, { ms, fn });
        return id as any;
      },
      clearInterval: (id: any) => {
        active.delete(id);
      },
    };

    const quotaIntervals = () => [...active.values()].filter((t) => t.ms === 30_000 || t.ms === 60_000);
    const telemetryIntervals = () => [...active.values()].filter((t) => t.ms === 10_000 || t.ms === 20_000);

    // Fire every registered interval once, drain any debounce timeouts, then let the
    // async polls settle. setImmediate leaves no handle behind.
    const tickAll = async () => {
      for (const t of [...active.values()]) {
        t.fn();
      }
      for (const fn of [...pendingTimeouts.values()]) {
        pendingTimeouts.clear();
        fn();
      }
      for (let i = 0; i < 5; i++) {
        await new Promise((r) => setImmediate(r));
      }
    };

    let quotaCalls = 0;
    const mockHubClient: any = {
      fetchQuota: async () => {
        quotaCalls++;
        return createMockQuota('online');
      },
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };

    const makeConfig = (multiplier: number): MonitorConfig => ({
      ...DEFAULT_CONFIG,
      refreshIntervalMs: 10_000,
      unfocusedRefreshIntervalMs: 20_000,
      quotaRefreshIntervalMs: 30_000,
      quotaUnfocusedMultiplier: multiplier,
    });

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [{ port: 1, csrfToken: 't', host: '127.0.0.1', source: 'process' }],
      workspacePaths: ['/w'],
      config: makeConfig(2),
      timerFactory: fakeTimers,
      watchFactory: () => ({ close() {} }),
    });

    await service.start();
    assert.strictEqual(telemetryIntervals().length, 1, 'telemetry timer registered');
    assert.strictEqual(telemetryIntervals()[0].ms, 10_000);
    assert.strictEqual(quotaIntervals().length, 1, 'quota timer registered');
    assert.strictEqual(quotaIntervals()[0].ms, 30_000, 'focused quota cadence is quotaRefreshIntervalMs');

    // The registered quota timer must actually poll when it fires.
    const callsBeforeTick = quotaCalls;
    await tickAll();
    assert.ok(quotaCalls > callsBeforeTick, 'firing the quota timer triggers a quota fetch');

    service.setWindowFocused(false);
    assert.deepStrictEqual(telemetryIntervals().map((t) => t.ms), [20_000]);
    assert.deepStrictEqual(quotaIntervals().map((t) => t.ms), [60_000], 'unfocused quota is interval * multiplier');

    service.updateConfig(makeConfig(0));
    assert.strictEqual(quotaIntervals().length, 0, 'multiplier 0 registers no quota timer while unfocused');
    // The paused timer was cleared, so no remaining timer can produce a quota fetch.
    const pausedCalls = quotaCalls;
    await tickAll();
    assert.strictEqual(quotaCalls, pausedCalls, 'no quota fetch while paused despite a stale timer reference');

    service.setWindowFocused(true);
    assert.deepStrictEqual(quotaIntervals().map((t) => t.ms), [30_000], 'quota polling resumes when focused');
    const resumedCalls = quotaCalls;
    await tickAll();
    assert.ok(quotaCalls > resumedCalls, 'quota polling resumes fetching after unpausing');

    service.dispose();
    service.dispose();
    assert.strictEqual(active.size, 0, 'no fake interval survives dispose');
    assert.strictEqual(pendingTimeouts.size, 0, 'no fake timeout survives dispose');
  });

  it('5. selectForPanel triggers refreshNow immediately when service is started', async () => {
    let refreshCount = 0;
    const mockLocalReader: any = {
      read: async () => {
        refreshCount++;
        return {
          summaries: [createMockSummary({ conversationId: 'sess-1' })],
          callsById: new Map(),
          lastConversationId: null,
        };
      },
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };

    const mockHubClient: any = {
      fetchQuota: async () => createMockQuota('offline'),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [],
      workspacePaths: ['/workspace/project'],
      config: { ...DEFAULT_CONFIG },
    });

    await service.start();
    assert.strictEqual(refreshCount, 1, 'Initial refresh on start');

    // Calling selectForPanel with non-null ID triggers refreshNow
    service.selectForPanel('sess-1');

    // Allow event loop tick for inFlight refreshNow to start/complete
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(refreshCount, 2, 'selectForPanel triggered immediate refresh');

    // Calling selectForPanel(null) does NOT trigger refreshNow
    service.selectForPanel(null);
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(refreshCount, 2, 'selectForPanel(null) did not trigger refresh');

    service.dispose();
  });

  it('6. refreshQuotaNow discovers endpoints when none cached and updates hub fields', async () => {
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    let discoverCalls = 0;
    const mockHubClient: any = {
      fetchQuota: async () => createMockQuota('online'),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => {
        discoverCalls++;
        return [{ port: 41001, csrfToken: 't', host: '127.0.0.1', source: 'process' }];
      },
      workspacePaths: ['/w'],
      config: { ...DEFAULT_CONFIG },
    });

    await service.refreshQuotaNow();
    assert.strictEqual(discoverCalls, 1, 'quota poll discovers endpoints when none cached');
    assert.strictEqual(service.getState().quota.status, 'online');
    assert.strictEqual(service.getState().hubStatus, 'connected');
    assert.strictEqual(service.getState().hubPort, 41001);
    assert.strictEqual(service.getState().hubSource, 'process');

    service.dispose();
  });

  it('7. refreshQuotaNow emits state on an all-offline poll and keeps the previous online numbers', async () => {
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    let quotaStatus: 'online' | 'offline' = 'online';
    const mockHubClient: any = {
      fetchQuota: async () => createMockQuota(quotaStatus),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };

    const emitted: MonitorState[] = [];
    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [{ port: 41001, csrfToken: 't', host: '127.0.0.1', source: 'process' }],
      workspacePaths: ['/w'],
      config: { ...DEFAULT_CONFIG },
      onDidUpdateState: (state) => {
        emitted.push({ ...state, quota: { ...state.quota } });
      },
    });

    await service.refreshQuotaNow();
    assert.strictEqual(emitted.length, 1, 'online poll emits once');
    const onlinePct = service.getState().quota.pools.gemini.fiveHour?.remainingPct;
    assert.strictEqual(onlinePct, 85);

    quotaStatus = 'offline';
    await service.refreshQuotaNow();
    assert.strictEqual(emitted.length, 2, 'all-offline poll still emits state once');
    assert.strictEqual(service.getState().quota.status, 'online', 'offline result does not overwrite an online snapshot');
    assert.strictEqual(
      service.getState().quota.pools.gemini.fiveHour?.remainingPct,
      85,
      'previous online numbers retained',
    );

    service.dispose();
  });

  it('8. Telemetry RPCs follow the hub that answered quota, not a dead endpoints[0]', async () => {
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    const dead: HubEndpoint = { port: 41001, csrfToken: 'dead', host: '127.0.0.1', source: 'exports' };
    const live: HubEndpoint = { port: 41002, csrfToken: 'live', host: '127.0.0.1', source: 'process' };
    const catalogPorts: Array<number | undefined> = [];
    const mockHubClient: any = {
      fetchQuota: async (ep: HubEndpoint) => createMockQuota(ep.port === live.port ? 'online' : 'offline'),
      fetchTrajectories: async () => new Map(),
      fetchModelCatalog: async (ep: HubEndpoint) => {
        catalogPorts.push(ep.port);
        return [];
      },
      fetchGeneratorMetadata: async () => [],
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [dead, live],
      workspacePaths: ['/w'],
      config: { ...DEFAULT_CONFIG },
    });

    await service.refreshQuotaNow();
    await service.refreshNow();

    assert.deepStrictEqual(catalogPorts, [live.port], 'model catalog fetched from the quota-answering hub');
    assert.strictEqual(service.getState().hubPort, live.port);

    service.dispose();
  });

  it('9. refreshQuotaNow picks the hub with the freshest window, not the first online one', async () => {
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    const lagging: HubEndpoint = { port: 45019, csrfToken: 'a', host: '127.0.0.1', source: 'exports' };
    const current: HubEndpoint = { port: 42643, csrfToken: 'b', host: '127.0.0.1', source: 'process' };
    const withReset = (resetTime: string): QuotaSnapshot => {
      const quota = createMockQuota('online');
      // Both pools roll together in reality; a stale second pool would otherwise mask
      // the comparison by contributing an older resetTime to both hubs.
      quota.pools.nonGoogle.fiveHour!.resetTime = resetTime;
      quota.pools.gemini.fiveHour!.resetTime = resetTime;
      quota.pools.gemini.fiveHour!.remainingPct = 0;
      quota.pools.gemini.fiveHour!.remainingFraction = 0;
      quota.pools.gemini.fiveHour!.isExhausted = true;
      quota.pools.gemini.fiveHour!.isReady = false;
      return quota;
    };
    const mockHubClient: any = {
      // Lagging hub is listed first and reports an old, already-reset window.
      fetchQuota: async (ep: HubEndpoint) =>
        withReset(ep.port === lagging.port ? '2026-11-26T14:15:42Z' : '2026-11-26T19:25:51Z'),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [lagging, current],
      workspacePaths: ['/w'],
      config: { ...DEFAULT_CONFIG },
    });

    await service.refreshQuotaNow();

    assert.strictEqual(service.getState().hubPort, current.port, 'fresher hub selected');
    assert.strictEqual(service.getState().hubSource, 'process');
    assert.strictEqual(service.getState().quota.pools.gemini.fiveHour?.resetTime, '2026-11-26T19:25:51Z');

    service.dispose();
  });

  it('13. a quota poll landing mid-telemetry is not reverted by the telemetry commit', async () => {
    // performRefresh captures quota before awaiting the RPCs. A quota poll that lands during
    // that window must survive the telemetry commit, not be spliced back over.
    const readReleases: Array<() => void> = [];
    let quotaValue = 0.85;
    const mockLocalReader: any = {
      read: async () => {
        await new Promise<void>((res) => readReleases.push(res));
        return { summaries: [], callsById: new Map(), lastConversationId: null };
      },
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    let holdTrajectories: (() => void) | null = null;
    const mockHubClient: any = {
      fetchQuota: async () => {
        const q = createMockQuota('online');
        q.pools.gemini.fiveHour!.remainingFraction = quotaValue;
        q.pools.gemini.fiveHour!.remainingPct = Math.round(quotaValue * 100);
        return q;
      },
      // Telemetry parks here so a quota poll can land mid-refresh.
      fetchTrajectories: async () =>
        new Promise((res) => {
          holdTrajectories = () => res(new Map());
        }),
      fetchGeneratorMetadata: async () => [],
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [{ port: 1, csrfToken: 't', host: '127.0.0.1', source: 'process' }],
      workspacePaths: ['/w'],
      timerFactory: {
        setTimeout: (fn: any, ms?: number) => setTimeout(fn, ms),
        clearTimeout: (id: any) => clearTimeout(id),
        setInterval: () => 1,
        clearInterval: () => {},
      },
      watchFactory: () => ({ close() {} }),
    });

    void service.start();
    await new Promise((r) => setTimeout(r, 10));
    readReleases.shift()!();
    // start()'s refresh is now parked inside fetchTrajectories, quota already at 0.85.
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(service.getState().quota.pools.gemini.fiveHour?.remainingPct, 85);

    quotaValue = 0.4;
    await service.refreshQuotaNow();
    assert.strictEqual(service.getState().quota.pools.gemini.fiveHour?.remainingPct, 40, 'quota poll published');

    // Let the parked telemetry pass finish and commit its state.
    holdTrajectories!();
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(
      service.getState().quota.pools.gemini.fiveHour?.remainingPct,
      40,
      'telemetry commit must not revert the fresher quota poll',
    );

    service.dispose();
  });

  it('10. refreshNow publishes quota before the heavy telemetry read finishes', async () => {
    // read() blocks once per call: a queue of resolvers so each held read can be released separately.
    const readReleases: Array<() => void> = [];
    let quotaValue = 0.8;
    let quotaFetchCount = 0;
    const published: number[] = [];

    const mockLocalReader: any = {
      read: async () => {
        await new Promise<void>((res) => {
          readReleases.push(res);
        });
        return { summaries: [], callsById: new Map(), lastConversationId: null };
      },
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };

    const mockHubClient: any = {
      fetchQuota: async () => {
        quotaFetchCount++;
        const q = createMockQuota('online');
        q.pools.gemini.fiveHour!.remainingFraction = quotaValue;
        q.pools.gemini.fiveHour!.remainingPct = Math.round(quotaValue * 100);
        return q;
      },
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [{ port: 1, csrfToken: 't', host: '127.0.0.1', source: 'process' }],
      workspacePaths: ['/w'],
      timerFactory: {
        setTimeout: (fn: any, ms?: number) => setTimeout(fn, ms),
        clearTimeout: (id: any) => clearTimeout(id),
        setInterval: () => 1,
        clearInterval: () => {},
      },
      watchFactory: () => ({ close() {} }),
      onDidUpdateState: (state) => published.push(state.quota.pools.gemini.fiveHour?.remainingFraction ?? -1),
    });

    // Let the start() refresh finish: it blocks in read(), so release it.
    void service.start();
    await new Promise((r) => setTimeout(r, 10));
    readReleases.shift()!();
    await new Promise((r) => setTimeout(r, 10));

    // start() polled quota once itself; from here on, automatic refreshes (timers,
    // watch events) leave quota to the quota timer.
    const afterStart = quotaFetchCount;
    assert.strictEqual(afterStart, 1, 'start() polls quota once instead of waiting for the first tick');

    // Now hold the heavy path open and ask for a manual refresh.
    const heavy = service.refreshNow();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(quotaFetchCount, afterStart, 'coalesced refresh without forceRescan does not poll quota');

    quotaValue = 0.4;
    const manual = service.refreshNow(true);
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(quotaFetchCount, afterStart + 1, 'manual refresh polls quota');

    // Quota must already be on screen although read() is still blocked.
    assert.ok(published.includes(0.4), 'quota published while heavy refresh is blocked');
    assert.strictEqual(service.getState().quota.pools.gemini.fiveHour?.remainingFraction, 0.4);

    // Drain every held read until both refreshes settle.
    let settled = false;
    const both = Promise.all([heavy, manual]).finally(() => {
      settled = true;
    });
    for (let i = 0; i < 100 && !settled; i++) {
      readReleases.shift()?.();
      await new Promise((r) => setTimeout(r, 5));
    }
    await both;
    service.dispose();
  });
  it('11. an unreachable hub keeps the last good quota flagged stale', async () => {
    let online = true;
    let geminiPct = 85;
    const mockHubClient: any = {
      fetchQuota: async () => {
        const quota = createMockQuota(online ? 'online' : 'offline');
        quota.pools.gemini.fiveHour!.remainingPct = geminiPct;
        quota.pools.gemini.fiveHour!.remainingFraction = geminiPct / 100;
        return quota;
      },
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };
    const service = new MonitorService({
      localReader: {
        read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
        flushCache: async () => {},
        clearMemoryCache: () => {},
      } as any,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [{ port: 1, csrfToken: 't', host: '127.0.0.1', source: 'process' }],
      workspacePaths: ['/w'],
      timerFactory: {
        setTimeout: (fn: any, ms?: number) => setTimeout(fn, ms),
        clearTimeout: (id: any) => clearTimeout(id),
        setInterval: () => 1,
        clearInterval: () => {},
      },
      watchFactory: () => ({ close() {} }),
    });
    await service.start();
    await service.refreshQuotaNow();
    assert.strictEqual(service.getState().quota.pools.gemini.fiveHour?.remainingPct, 85);
    assert.ok(!service.getState().quota.isStale, 'a fresh online snapshot is not stale');

    online = false;
    await service.refreshQuotaNow();
    const q = service.getState().quota;
    assert.strictEqual(q.status, 'online', 'last good snapshot is kept');
    assert.strictEqual(q.isStale, true);
    assert.strictEqual(q.pools.gemini.fiveHour?.remainingPct, 85, 'numbers are not zeroed');

    // A consumer mutating the published snapshot must not poison the cached good one.
    q.pools.gemini.fiveHour!.remainingPct = 1;
    await service.refreshQuotaNow();
    assert.strictEqual(
      service.getState().quota.pools.gemini.fiveHour?.remainingPct,
      85,
      'last good snapshot is not shared with the published one',
    );

    // Recovery: a hub that answers again clears the flag and publishes current numbers.
    online = true;
    geminiPct = 40;
    await service.refreshQuotaNow();
    const recovered = service.getState().quota;
    assert.ok(!recovered.isStale, 'a recovered hub clears the stale flag');
    assert.strictEqual(recovered.pools.gemini.fiveHour?.remainingPct, 40, 'recovered numbers are current');
    service.dispose();
  });

  it('14. per-account lastGoodQuota isolation: switching from Account A to B then hub offline never serves A\'s cached numbers under B', async () => {
    let email: string | null = 'A@Example.com';
    let online = true;
    let geminiPct = 85;
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    const mockHubClient: any = {
      fetchQuota: async () => {
        const q = createMockQuota(online ? 'online' : 'offline');
        if (online) {
          q.pools.gemini.fiveHour!.remainingPct = geminiPct;
          q.pools.gemini.fiveHour!.remainingFraction = geminiPct / 100;
        }
        return q;
      },
      fetchUserIdentity: async () => (email ? { email } : null),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };
    const upserted: string[] = [];
    const accountStore: any = {
      upsertSeenAccount: async (identity: { email: string }) => {
        upserted.push(identity.email);
        return {
          email: identity.email.toLowerCase(),
          firstSeenAt: '2026-11-27T00:00:00Z',
          lastSeenAt: '2026-11-27T00:00:00Z',
          status: 'active',
        };
      },
      listAccounts: () => [],
      saveSnapshot: async () => {},
      getSnapshot: () => null,
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [{ port: 1, csrfToken: 't', host: '127.0.0.1', source: 'process' }],
      workspacePaths: ['/w'],
      config: { ...DEFAULT_CONFIG },
      accountStore,
    });

    // Poll 1: Account A online at 85%.
    await service.refreshQuotaNow();
    assert.strictEqual(service.getState().activeAccount?.email, 'a@example.com', 'active account upserted');
    assert.strictEqual(service.getState().quota.pools.gemini.fiveHour?.remainingPct, 85);

    // Poll 2: hub now serves Account B at 60%.
    email = 'b@example.com';
    geminiPct = 60;
    await service.refreshQuotaNow();
    assert.strictEqual(service.getState().quota.pools.gemini.fiveHour?.remainingPct, 60);

    // Poll 3: hub goes offline while on Account B. B must serve only B's own last good
    // snapshot (60, stale) — never Account A's cached 85.
    online = false;
    await service.refreshQuotaNow();
    const stale = service.getState().quota;
    assert.strictEqual(stale.status, 'online', 'B keeps its own last good snapshot');
    assert.strictEqual(stale.isStale, true);
    assert.strictEqual(
      stale.pools.gemini.fiveHour?.remainingPct,
      60,
      'B does NOT inherit Account A\'s 85%',
    );

    const snaps = service.getState().accountSnapshots ?? {};
    assert.strictEqual(snaps['a@example.com']?.pools.gemini.fiveHour?.remainingPct, 85, 'A snapshot retained');
    assert.strictEqual(snaps['b@example.com']?.pools.gemini.fiveHour?.remainingPct, 60, 'B snapshot recorded');
    assert.deepStrictEqual(
      upserted.map((e) => e.toLowerCase()),
      ['a@example.com', 'b@example.com'],
      'each observed account upserted once per transition',
    );

    service.dispose();
  });

  it('15. auto-capture fires on active email transition, is idempotent, and history receives a lowercased email', async () => {
    let email: string | null = null;
    const captures: string[] = [];
    const historyEmails: string[] = [];
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    const mockHubClient: any = {
      fetchQuota: async () => createMockQuota('online'),
      fetchUserIdentity: async () => (email ? { email } : null),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };
    const vaultService: any = {
      captureActiveCredential: async (e: string) => {
        captures.push(e);
        return { captured: true };
      },
    };
    const historyStore: any = {
      recordSnapshot: async (e: string) => {
        historyEmails.push(e);
      },
      getHistory: () => [],
    };
    const baseDeps: MonitorServiceDeps = {
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [{ port: 1, csrfToken: 't', host: '127.0.0.1', source: 'process' }],
      workspacePaths: ['/w'],
    };

    const service = new MonitorService({
      ...baseDeps,
      config: { ...DEFAULT_CONFIG, autoCaptureVault: true },
      vaultService,
      historyStore,
    });

    // Transition null -> a@example.com triggers capture with the normalized email.
    email = 'A@Example.com';
    await service.refreshQuotaNow();
    assert.deepStrictEqual(captures, ['a@example.com'], 'captured once with normalized email');
    assert.deepStrictEqual(historyEmails, ['a@example.com'], 'history email is canonical lowercase');

    // Unchanged email: no duplicate capture.
    await service.refreshQuotaNow();
    assert.strictEqual(captures.length, 1, 'no capture when the email is unchanged');

    // Transition a@example.com -> b@example.com triggers a second capture.
    email = 'b@example.com';
    await service.refreshQuotaNow();
    assert.deepStrictEqual(captures, ['a@example.com', 'b@example.com'], 'captured on email transition');

    service.dispose();

    // autoCaptureVault disabled: no capture at all.
    const disabled = new MonitorService({
      ...baseDeps,
      config: { ...DEFAULT_CONFIG, autoCaptureVault: false },
      vaultService,
      historyStore,
    });
    email = 'c@example.com';
    await disabled.refreshQuotaNow();
    assert.strictEqual(captures.length, 2, 'no capture when autoCaptureVault is false');
    disabled.dispose();

    // Vault unavailable: the poll succeeds and nothing captures.
    const noVault = new MonitorService({ ...baseDeps, config: { ...DEFAULT_CONFIG }, historyStore });
    email = 'd@example.com';
    await noVault.refreshQuotaNow();
    assert.strictEqual(captures.length, 2, 'never captures when the vault is unavailable');
    assert.strictEqual(noVault.getState().quota.status, 'online');
    noVault.dispose();
  });

  it('16. QuotaAlertService is evaluated per poll and emitted through onQuotaAlerts below lowQuotaThresholdPct', async () => {
    let geminiPct = 85;
    const emitted: QuotaAlertEvent[][] = [];
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    const mockHubClient: any = {
      fetchQuota: async () => {
        const q = createMockQuota('online');
        q.pools.gemini.fiveHour!.remainingPct = geminiPct;
        q.pools.gemini.fiveHour!.remainingFraction = geminiPct / 100;
        return q;
      },
      fetchUserIdentity: async () => ({ email: 'a@example.com' }),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [{ port: 1, csrfToken: 't', host: '127.0.0.1', source: 'process' }],
      workspacePaths: ['/w'],
      config: { ...DEFAULT_CONFIG, lowQuotaThresholdPct: 20 },
      alertService: new QuotaAlertService(),
      onQuotaAlerts: (events) => emitted.push(events),
    });

    await service.refreshQuotaNow();
    assert.strictEqual(emitted.length, 1, 'alerts evaluated on the first poll');
    assert.strictEqual(emitted[0]?.length, 0, 'no alert while quota is above the threshold');

    geminiPct = 10;
    await service.refreshQuotaNow();
    assert.strictEqual(emitted.length, 2, 'alert evaluated on every poll');
    const lows = (emitted[1] ?? []).filter((e) => e.kind === 'low');
    assert.strictEqual(lows.length, 1, 'low alert fired below threshold');
    assert.strictEqual(lows[0].email, 'a@example.com');
    assert.ok(
      lows[0].pools.some((p) => p.poolKey === 'gemini' && p.remainingPct === 10),
      'low alert carries the gemini pool at 10%',
    );

    service.dispose();
  });

  it('17. diagnostics surface host info and hub pid/port/source', async () => {
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    const mockHubClient: any = {
      fetchQuota: async () => createMockQuota('online'),
      fetchUserIdentity: async () => ({ email: 'a@example.com' }),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [
        { port: 41001, csrfToken: 't', host: '127.0.0.1', source: 'daemon-file', pid: 4242 },
      ],
      workspacePaths: ['/w'],
      config: { ...DEFAULT_CONFIG },
      hostDiagnostics: { hostEditor: 'vscode', isStandaloneIde: false },
    });

    await service.refreshQuotaNow();
    const d = service.getState().diagnostics!;
    assert.strictEqual(d.hostEditor, 'vscode');
    assert.strictEqual(d.isStandaloneIde, false);
    assert.strictEqual(d.platform, os.platform());
    assert.strictEqual(d.hubPid, 4242, 'hub pid recorded from the winning endpoint');
    assert.strictEqual(d.hubPort, 41001);
    assert.strictEqual(d.hubSource, 'daemon-file');
    assert.strictEqual(d.osKeyringBackend, 'none', 'no vault injected: keyring backend degrades to none');

    service.dispose();
  });

  it('18. failed auto-capture is retried on later polls; only a confirmed capture is latched', async () => {
    const email = 'a@example.com';
    let shouldThrow = false;
    let captureResult: { captured: boolean; reason?: string } = { captured: false, reason: 'email_mismatch' };
    const captures: string[] = [];
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    const mockHubClient: any = {
      fetchQuota: async () => createMockQuota('online'),
      fetchUserIdentity: async () => ({ email }),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };
    const vaultService: any = {
      captureActiveCredential: async (e: string) => {
        captures.push(e);
        if (shouldThrow) {
          throw new Error('vault unavailable');
        }
        return captureResult;
      },
    };

    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [{ port: 1, csrfToken: 't', host: '127.0.0.1', source: 'process' }],
      workspacePaths: ['/w'],
      config: { ...DEFAULT_CONFIG, autoCaptureVault: true },
      vaultService,
    });

    // (a) A throwing capture is retried on the next poll with the same email.
    shouldThrow = true;
    await service.refreshQuotaNow();
    await service.refreshQuotaNow();
    assert.deepStrictEqual(captures, ['a@example.com', 'a@example.com'], 'throwing capture is retried');

    // (b) A soft `{ captured: false, reason: 'email_mismatch' }` is retried and succeeds
    // once the vault reports a real capture (e.g. the IDE signed into the hub's account).
    shouldThrow = false;
    await service.refreshQuotaNow();
    assert.strictEqual(captures.length, 3, 'soft email_mismatch failure is retried');
    captureResult = { captured: true };
    await service.refreshQuotaNow();
    assert.strictEqual(captures.length, 4, 'capture retried after soft failure and succeeded');

    // (c) A confirmed capture is not repeated on an unchanged email.
    await service.refreshQuotaNow();
    assert.strictEqual(captures.length, 4, 'no repeat after a confirmed capture');

    service.dispose();
  });

  it('19. lowQuotaThresholdPct is clamped to the 5-50 range at runtime', async () => {
    let geminiPct = 4;
    const emitted: QuotaAlertEvent[][] = [];
    const mockLocalReader: any = {
      read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
      flushCache: async () => {},
      clearMemoryCache: () => {},
    };
    const mockHubClient: any = {
      fetchQuota: async () => {
        const q = createMockQuota('online');
        q.pools.gemini.fiveHour!.remainingPct = geminiPct;
        q.pools.gemini.fiveHour!.remainingFraction = geminiPct / 100;
        return q;
      },
      fetchUserIdentity: async () => ({ email: 'a@example.com' }),
      fetchTrajectories: async () => new Map(),
      fetchGeneratorMetadata: async () => [],
    };

    // An out-of-bounds settings.json value of 0 must behave as 5: a 4% pool fires low.
    const service = new MonitorService({
      localReader: mockLocalReader,
      hubClient: mockHubClient,
      discoverEndpoints: async () => [{ port: 1, csrfToken: 't', host: '127.0.0.1', source: 'process' }],
      workspacePaths: ['/w'],
      config: { ...DEFAULT_CONFIG, lowQuotaThresholdPct: 0 },
      alertService: new QuotaAlertService(),
      onQuotaAlerts: (events) => emitted.push(events),
    });

    await service.refreshQuotaNow();
    const lows = (emitted[0] ?? []).filter((e) => e.kind === 'low');
    assert.strictEqual(lows.length, 1, '4% fires low with an out-of-bounds threshold of 0 clamped to 5');

    service.dispose();
  });

  it('12. telemetry ignores a quota endpoint the latest discovery no longer lists', async () => {
    const first: HubEndpoint = { port: 41001, csrfToken: 'a', host: '127.0.0.1', source: 'exports' };
    const second: HubEndpoint = { port: 41002, csrfToken: 'b', host: '127.0.0.1', source: 'process' };
    let endpoints: HubEndpoint[] = [first, second];
    const catalogPorts: number[] = [];
    const mockHubClient: any = {
      fetchQuota: async (ep: HubEndpoint) => createMockQuota(ep.port === second.port ? 'online' : 'offline'),
      fetchTrajectories: async () => new Map(),
      fetchModelCatalog: async (ep: HubEndpoint) => {
        catalogPorts.push(ep.port);
        return [];
      },
      fetchGeneratorMetadata: async () => [],
    };

    const service = new MonitorService({
      localReader: {
        read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
        flushCache: async () => {},
        clearMemoryCache: () => {},
      } as any,
      hubClient: mockHubClient,
      discoverEndpoints: async () => endpoints,
      workspacePaths: ['/w'],
    });

    await service.refreshQuotaNow();
    endpoints = [first];
    await service.refreshNow(true);

    assert.deepStrictEqual(catalogPorts, [first.port], 'stale quota endpoint falls back to endpoints[0]');
    assert.strictEqual(service.getState().hubPort, first.port);
    service.dispose();
  });

  it('13. pollQuota re-discovers endpoints when a cached endpoint starts failing or going offline', async () => {
    const staleEp: HubEndpoint = { port: 41011, csrfToken: 'a', host: '127.0.0.1', source: 'exports' };
    const freshEp: HubEndpoint = { port: 41012, csrfToken: 'b', host: '127.0.0.1', source: 'process' };
    let discoverCalls = 0;
    let staleFailing = false;

    const service = new MonitorService({
      localReader: {
        read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
        flushCache: async () => {},
        clearMemoryCache: () => {},
      } as any,
      hubClient: {
        fetchQuota: async (ep: HubEndpoint) => {
          if (ep.port === staleEp.port && staleFailing) {
            return createMockQuota('offline');
          }
          return createMockQuota('online');
        },
        fetchTrajectories: async () => new Map(),
        fetchModelCatalog: async () => [],
        fetchGeneratorMetadata: async () => [],
      } as any,
      discoverEndpoints: async () => {
        discoverCalls++;
        return discoverCalls === 1 ? [staleEp] : [freshEp];
      },
      workspacePaths: ['/w'],
    });

    await service.refreshQuotaNow();
    assert.strictEqual(discoverCalls, 1);
    assert.strictEqual(service.getState().hubPort, staleEp.port);

    staleFailing = true;
    await service.refreshQuotaNow();
    assert.strictEqual(discoverCalls, 2, 're-discovers when cached endpoint goes offline');
    assert.strictEqual(service.getState().hubPort, freshEp.port);
    assert.strictEqual(service.getState().quota.status, 'online');
    service.dispose();
  });

  it('14. refreshQuotaNow(true) forces endpoint re-discovery even when cached endpoint is online', async () => {
    const ep1: HubEndpoint = { port: 41021, csrfToken: 'a', host: '127.0.0.1', source: 'exports' };
    const ep2: HubEndpoint = { port: 41022, csrfToken: 'b', host: '127.0.0.1', source: 'process' };
    let discoverCalls = 0;

    const service = new MonitorService({
      localReader: {
        read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
        flushCache: async () => {},
        clearMemoryCache: () => {},
      } as any,
      hubClient: {
        fetchQuota: async () => createMockQuota('online'),
        fetchTrajectories: async () => new Map(),
        fetchModelCatalog: async () => [],
        fetchGeneratorMetadata: async () => [],
      } as any,
      discoverEndpoints: async () => {
        discoverCalls++;
        return discoverCalls === 1 ? [ep1] : [ep2];
      },
      workspacePaths: ['/w'],
    });

    await service.refreshQuotaNow();
    assert.strictEqual(discoverCalls, 1);
    assert.strictEqual(service.getState().hubPort, ep1.port);

    await service.refreshQuotaNow(true);
    assert.strictEqual(discoverCalls, 2, 'forceRediscover clears cached endpoints');
    assert.strictEqual(service.getState().hubPort, ep2.port);
    service.dispose();
  });

  it('15. performRefresh reuses cached discoveredEndpoints when non-empty', async () => {
    const ep: HubEndpoint = { port: 41031, csrfToken: 'a', host: '127.0.0.1', source: 'exports' };
    let discoverCalls = 0;

    const service = new MonitorService({
      localReader: {
        read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
        flushCache: async () => {},
        clearMemoryCache: () => {},
      } as any,
      hubClient: {
        fetchQuota: async () => createMockQuota('online'),
        fetchTrajectories: async () => new Map(),
        fetchModelCatalog: async () => [],
        fetchGeneratorMetadata: async () => [],
      } as any,
      discoverEndpoints: async () => {
        discoverCalls++;
        return [ep];
      },
      workspacePaths: ['/w'],
    });

    await service.refreshNow();
    assert.strictEqual(discoverCalls, 1);

    await service.refreshNow();
    assert.strictEqual(discoverCalls, 1, 'subsequent refreshNow reuses cached discoveredEndpoints');

    await service.refreshNow(true);
    assert.strictEqual(discoverCalls, 2, 'refreshNow(true) forces endpoint re-discovery');
    service.dispose();
  });

  it('16. scheduleResetAlarm fires after resetTime + 2s when started and clears on dispose', async () => {
    const ep: HubEndpoint = { port: 41041, csrfToken: 'a', host: '127.0.0.1', source: 'exports' };
    const nowMs = Date.parse('2026-11-14T04:00:00Z');
    const resetIso = '2026-11-14T04:05:00Z';
    let quotaCalls = 0;
    const timeouts = new Map<number, { fn: () => void; ms: number }>();
    const clearedTimeouts: number[] = [];
    let nextId = 1;

    const fakeTimers: NonNullable<MonitorServiceDeps['timerFactory']> = {
      setTimeout: (fn, ms) => {
        const id = nextId++;
        timeouts.set(id, { fn, ms: ms ?? 0 });
        return id;
      },
      clearTimeout: (id) => {
        timeouts.delete(id as number);
        clearedTimeouts.push(id as number);
      },
      setInterval: () => nextId++,
      clearInterval: () => {},
    };

    const service = new MonitorService({
      localReader: {
        read: async () => ({ summaries: [], callsById: new Map(), lastConversationId: null }),
        flushCache: async () => {},
        clearMemoryCache: () => {},
      } as any,
      hubClient: {
        fetchQuota: async () => {
          quotaCalls++;
          const q = createMockQuota('online');
          q.pools.gemini.fiveHour!.resetTime = resetIso;
          q.pools.nonGoogle.fiveHour!.resetTime = '2026-11-14T04:30:00Z';
          return q;
        },
        fetchTrajectories: async () => new Map(),
        fetchModelCatalog: async () => [],
        fetchGeneratorMetadata: async () => [],
      } as any,
      discoverEndpoints: async () => [ep],
      workspacePaths: ['/w'],
      now: () => nowMs,
      timerFactory: fakeTimers,
      watchFactory: () => null,
    });

    await service.start();
    assert.strictEqual(quotaCalls, 1);
    assert.strictEqual(timeouts.size, 1);
    const [firstId, firstEntry] = Array.from(timeouts.entries())[0];
    assert.strictEqual(firstEntry.ms, 5 * 60 * 1000 + 2000, 'schedules at earliest resetTime + 2s');

    // Firing the alarm triggers refreshQuotaNow() and schedules the next alarm.
    timeouts.delete(firstId);
    firstEntry.fn();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(quotaCalls, 2);
    assert.strictEqual(timeouts.size, 1);
    const secondId = Array.from(timeouts.keys())[0];

    service.dispose();
    assert.ok(clearedTimeouts.includes(secondId), 'dispose clears pending resetAlarmTimer');
    assert.strictEqual(timeouts.size, 0);
  });
});
