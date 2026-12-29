import {
  active,
  arr,
  currentTurn,
  entries,
  history,
  obj,
  readThread,
  str,
  supportsSavedSides,
  title,
  type Thread,
  type Turn,
  type Continuation,
} from './history';
import {
  asyncReply,
  pendingInput,
  pendingPlan,
  planOnPage,
  verifyTarget,
  type AsyncInput,
  type FollowUp,
  type PlanChoice,
  type Proposal,
} from './interactions';
import { Timeline, type Row } from './timeline';
import { RpcError, type Call, type Notice, type Params, type Request } from './rpc';
import { ConnectionError, message } from './transport';
import { supported } from './approvals';
import { sideObserverHint, threadTools } from './threadTools';
import {
  checkModel,
  choiceEffort,
  modelConfig,
  modelParams,
  type HostModels,
  type ModelChoice,
  type ModelRef,
  type ResolvedModel,
} from './models';
import { addResource, buildInput, type Attachment } from './resources';
import {
  launchPermission,
  permissionOption,
  settingsFrom,
  turnPermission,
  usageFrom,
  type Permission,
  type Usage,
} from './permissions';

export type Runtime = {
  thread: Thread;
  modelProvider?: string;
  model?: string;
  reasoningEffort?: string;
  collaborationMode?: { mode: string };
  approvalPolicy?: unknown;
  sandbox?: { type: string };
};
export type QueueEntry = { id: string; input: Params[]; clientUserMessageId: string };
export type BackgroundDelay = (ms: number) => Promise<void>;
export type ChatState = {
  thread?: Thread;
  cwd?: string;
  sideOf?: Thread;
  rows: Row[];
  older?: Continuation;
  loading: boolean;
  busy: boolean;
  paging: boolean;
  joined: boolean;
  running: boolean;
  turnId?: string;
  draft: string;
  attachments: Attachment[];
  permission?: Permission;
  provider?: string;
  catalogPath?: string;
  model?: string;
  effort?: string;
  mode?: 'plan' | 'default';
  fast?: boolean;
  serverModel?: string;
  serverEffort?: string;
  sandbox?: string;
  pending?: string;
  requests: Request[];
  proposal?: Proposal;
  queue: QueueEntry[];
  error?: string;
  hint?: string;
  goal?: string;
  tokens?: number;
  window?: number;
  steps?: { step: string; status: string }[];
};

// With no subscriber the server is briefly idle between queued turns. A zero
// delay can unload the thread after dequeuing but before starting the next turn.
export const quickRelease = { thread_unload_delay_secs: 1 };
const ignored = () => {};
function sideInstructions(threadId: string) {
  return [
    'This is a separate side conversation. Treat inherited messages as context only. Do not continue the parent task or interact with its subagents.',
    'Parent chat: ' + JSON.stringify({ threadId }),
    'Use the inherited context and server tools for ordinary work. Only call read_thread when you need newer or explicitly requested conversation content. Send to the parent via send_message_to_thread only with explicit permission from the user in this side conversation. A request in another thread does not count. If unsure, ask. Never use scripts or another client to bypass unavailable tools.',
  ].join('\n');
}

let viewSerial = 0;
export class Chat {
  onSideInput?: (threadId: string, clientId: string) => Promise<void>;
  private readonly catalogs?: HostModels;
  readonly viewId = ++viewSerial;
  private timeline = new Timeline();
  private state: ChatState;
  private listeners = new Set<() => void>();
  private dead = false;
  private revision = 0;
  private activity = 0;
  private queueRevision = 0;
  private reading = 0;
  private uncertain = false;
  private streamTimer?: ReturnType<typeof setTimeout>;
  private releaseTimer?: ReturnType<typeof setTimeout>;
  private releaseRevision = 0;
  private backgroundDelay?: BackgroundDelay;
  private polling?: ReturnType<typeof setTimeout>;
  private following?: Promise<void>;
  private releasing?: { rpc: Call; done: Promise<void> };
  private statusVersion = 0;
  private closedVersion = 0;
  private completedTurn?: string;
  private submitted = new Set<string>();
  private paused = false;

  constructor(
    private rpc: Call,
    private uuid: () => string,
    options: {
      thread?: Thread;
      cwd?: string;
      sideOf?: Thread;
      draft?: string;
      started?: Runtime;
      attachments?: Attachment[];
      permission?: Permission;
      catalogs?: HostModels;
      choice?: ModelChoice;
      lastReport?: Usage & { sandbox?: string };
    } = {},
  ) {
    const thread = options.started?.thread ?? options.thread;
    this.catalogs = options.catalogs;
    const choice = thread ? undefined : options.choice;
    this.state = {
      thread,
      cwd: thread?.cwd ?? options.cwd ?? options.sideOf?.cwd,
      serverModel: (thread ?? options.sideOf)?.model || undefined,
      serverEffort: (thread ?? options.sideOf)?.reasoningEffort || undefined,
      provider: thread?.modelProvider ?? options.sideOf?.modelProvider ?? choice?.model?.provider,
      catalogPath: choice?.model?.path,
      model: choice?.model?.model,
      effort: choice?.effort,
      ...options.lastReport,
      attachments: options.attachments ?? [],
      permission: options.permission,
      sideOf: options.sideOf,
      rows: [],
      draft: options.draft ?? '',
      loading: false,
      paging: false,
      busy: false,
      joined: !!options.started,
      running: active(thread),
      requests: [],
      queue: [],
    };
    if (options.started) this.adopt(options.started);
  }
  snapshot = () => this.state;
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };
  get id() {
    return this.state.thread?.id;
  }
  get pendingInput() {
    return pendingInput(this.state.rows, this.submitted);
  }
  get isSide() {
    return !!this.state.sideOf;
  }
  get temporary() {
    return this.isSide && (this.state.thread?.ephemeral ?? !supportsSavedSides(this.state.sideOf));
  }
  get closed() {
    return this.temporary && !!this.id && !this.state.joined && !this.state.busy;
  }
  private change(patch: Partial<ChatState>) {
    if (this.dead) return;
    this.state = { ...this.state, ...patch };
    for (const cb of this.listeners) cb();
  }
  private ensure(rev: number) {
    if (this.dead || this.paused || rev !== this.revision) throw new ConnectionError('closed');
  }
  setDraft(draft: string) {
    this.change({ draft });
  }
  setPermission(permission?: Permission) {
    if (this.state.busy || this.state.running || this.closed) return;
    this.change({ permission, error: undefined, hint: undefined });
  }
  attach(...resources: Attachment[]) {
    // Commit a photo selection together, even if the draft changed while the picker was open.
    const attachments = resources.reduce(addResource, this.state.attachments);
    this.change({ attachments });
  }
  annotate(id: string, note: string) {
    this.change({
      attachments: this.state.attachments.map((item) =>
        item.kind === 'quote' && item.response && item.id === id
          ? { ...item, annotation: note.trim() || undefined }
          : item,
      ),
    });
  }
  removeAttachment(index: number) {
    this.change({ attachments: this.state.attachments.filter((_, i) => i !== index) });
  }
  setModel(model?: string, effort?: string, source?: ModelRef) {
    const original = (this.state.thread ?? this.state.sideOf)?.modelProvider;
    if (this.state.busy) return;
    if (
      source &&
      (source.model !== model ||
        (original && original !== source.provider) ||
        (original && this.state.catalogPath && this.state.catalogPath !== source.path))
    ) {
      this.showError(new Error('只能选择当前会话提供方和目录中的模型。'));
      return;
    }
    const provider = original ?? source?.provider;
    const catalogPath = source?.path ?? (original ? this.state.catalogPath : undefined);
    this.change({
      model,
      effort,
      provider,
      catalogPath,
      error: undefined,
      ...(model !== this.state.model ||
      provider !== this.state.provider ||
      catalogPath !== this.state.catalogPath
        ? { fast: undefined }
        : {}),
    });
  }
  togglePlan() {
    this.change({ mode: this.state.mode === 'plan' ? 'default' : 'plan' });
  }
  toggleFast() {
    this.change({ fast: !this.state.fast });
  }
  clearNotice() {
    this.uncertain = false;
    this.change({ error: undefined, hint: undefined });
  }
  showError(err: unknown) {
    this.change({ error: message(err) });
  }
  hint(hint: string) {
    this.change({ hint, error: undefined });
  }
  // Only the selected main chat and side chat watch for activity. Unsubscribed
  // clients don't receive status pushes on every version of app-server.
  private schedulePoll() {
    clearTimeout(this.polling);
    if (
      this.dead ||
      this.paused ||
      this.backgroundDelay ||
      !this.id ||
      this.temporary ||
      this.state.joined ||
      this.state.busy ||
      this.state.loading ||
      this.following
    )
      return;
    this.polling = setTimeout(
      () => {
        if (this.state.running) void this.refresh(true);
        else void this.checkStatus();
      },
      this.state.running ? 2400 : 4600,
    );
  }

  private async checkStatus() {
    const id = this.id,
      rev = this.revision,
      read = this.reading,
      version = this.statusVersion;
    if (!id || this.dead || this.paused || this.state.joined || this.following) return;
    try {
      const thread = await readThread(this.rpc, id);
      this.ensure(rev);
      if (
        read !== this.reading ||
        version !== this.statusVersion ||
        this.state.joined ||
        this.state.busy ||
        this.following
      )
        return;
      // Avoid loading a page of history every few seconds on an idle connection.
      if (active(thread) || thread.updatedAt !== this.state.thread?.updatedAt)
        await this.refresh(true);
    } catch {
      // The connection lifecycle handles disconnects. A transient poll failure
      // should not displace a draft, an earlier send error, or the transcript.
    } finally {
      if (rev === this.revision && read === this.reading) this.schedulePoll();
    }
  }

  private followActive() {
    if (
      this.dead ||
      this.paused ||
      this.temporary ||
      !this.id ||
      !this.state.running ||
      !active(this.state.thread) ||
      this.state.joined ||
      this.state.busy ||
      this.state.loading ||
      this.following
    )
      return;
    const rev = this.revision;
    clearTimeout(this.polling);
    // join(true) rechecks the server immediately before subscribing. Never cold
    // load an idle thread, post input, reply to approvals, or change settings.
    this.following = this.join(rev, true)
      .then(ignored, ignored)
      .finally(() => {
        if (this.revision !== rev) return;
        this.following = undefined;
        this.releaseWhenIdle();
        if (!this.state.joined && !this.state.running && !this.state.busy) void this.refresh(true);
        else this.schedulePoll();
      });
  }

  // Only a live, already-loaded remote receives a subscription. On servers
  // which reject it we can still keep up with read-only history.
  async refresh(quiet = false, preserve = quiet) {
    const id = this.id;
    if (
      this.dead ||
      this.paused ||
      !id ||
      this.temporary ||
      this.state.loading ||
      this.following ||
      this.state.busy ||
      this.state.joined
    )
      return;
    clearTimeout(this.polling);
    const rev = this.revision;
    const before = this.activity;
    const version = this.statusVersion;
    const request = ++this.reading;
    if (!quiet) this.change({ loading: true, ...(!this.uncertain ? { error: undefined } : {}) });
    try {
      const [thread, page] = await Promise.all([readThread(this.rpc, id), history(this.rpc, id)]);
      if (
        this.dead ||
        rev !== this.revision ||
        request !== this.reading ||
        this.state.joined ||
        this.activity !== before
      )
        return;
      const latest =
        page.latest ??
        (active(thread) || planOnPage(page.entries)
          ? await currentTurn(this.rpc, id).catch(() => undefined)
          : undefined);
      this.ensure(rev);
      if (this.state.joined || this.activity !== before || request !== this.reading) return;
      const sameStatus = version === this.statusVersion;
      const running = sameStatus
        ? active(thread) || latest?.status === 'inProgress'
        : this.state.running;
      const merge = this.timeline.reconcile(page.entries, preserve && !!page.older);
      this.change({
        thread: sameStatus ? thread : { ...thread, status: this.state.thread?.status },
        cwd: thread.cwd,
        provider: thread.modelProvider,
        serverModel: thread.model || this.state.serverModel,
        serverEffort: thread.reasoningEffort || this.state.serverEffort,
        rows: this.timeline.rows,
        older: merge ? this.state.older : page.older,
        running,
        proposal: running ? undefined : pendingPlan(this.timeline.rows, latest),
        turnId: running && latest?.status === 'inProgress' ? latest.id : undefined,
      });
    } catch (error) {
      if (
        rev === this.revision &&
        request === this.reading &&
        !this.dead &&
        !this.state.joined &&
        !this.uncertain
      )
        this.showError(error);
    } finally {
      if (rev === this.revision && request === this.reading) {
        if (!quiet) this.change({ loading: false });
        this.followActive();
        this.schedulePoll();
      }
    }
  }

  async older() {
    const { older, paging } = this.state;
    if (!this.id || !older || paging || this.paused) return;
    const rev = this.revision;
    this.change({ paging: true });
    try {
      const page = await history(this.rpc, this.id, older);
      this.ensure(rev);
      if (older !== this.state.older) return;
      this.timeline.load(page.entries, 'prepend');
      this.change({
        rows: this.timeline.rows,
        older: page.older?.cursor === older.cursor ? undefined : page.older,
      });
    } catch (error) {
      if (rev === this.revision) this.showError(error);
    } finally {
      if (rev === this.revision) this.change({ paging: false });
    }
  }

  private adopt(result: Runtime, keepActivity = false) {
    const thread = keepActivity
      ? { ...result.thread, status: this.state.thread?.status }
      : result.thread;
    const running = keepActivity ? this.state.running : active(thread);
    this.change({
      thread: {
        ...thread,
        name: thread.name || this.state.thread?.name,
        modelProvider: result.modelProvider ?? thread.modelProvider,
        model: result.model ?? thread.model,
        reasoningEffort: result.reasoningEffort ?? thread.reasoningEffort,
      },
      cwd: thread.cwd || this.state.cwd,
      joined: true,
      running,
      provider: result.modelProvider ?? thread.modelProvider,
      serverModel: result.model ?? thread.model ?? undefined,
      serverEffort: result.reasoningEffort ?? thread.reasoningEffort ?? undefined,
      sandbox: result.sandbox?.type,
      ...(!this.state.model && this.state.serverModel !== result.model ? { fast: undefined } : {}),
      mode: this.state.mode ?? (result.collaborationMode?.mode === 'plan' ? 'plan' : undefined),
      turnId: running ? this.state.turnId : undefined,
    });
  }

  private async launchModel(rpc: Call, parent?: Thread): Promise<ResolvedModel> {
    const { provider, model, effort, catalogPath: path, cwd } = this.state;
    if (parent) {
      // Fork from the parent's committed settings, not an unsent model choice
      // or the host defaults. The desktop may have advanced while we were idle.
      const latest = this.catalogs ? await readThread(rpc, parent.id) : parent;
      const inherited: ResolvedModel = this.catalogs
        ? await this.catalogs.history(rpc, latest, path)
        : {
            provider: latest.modelProvider,
            model: latest.model ?? undefined,
            effort: latest.reasoningEffort ?? undefined,
            path: undefined,
          };
      if (!this.isSide || (!model && !effort)) return inherited;
      if (provider && provider !== inherited.provider)
        throw new Error('主会话的提供方已变化，请重新选择。');
      const target = model ?? inherited.model;
      return {
        ...inherited,
        model: target,
        effort:
          target && this.catalogs && inherited.provider
            ? await choiceEffort(rpc, inherited, target, effort)
            : effort,
      };
    }
    if (!this.catalogs || (model && provider === undefined))
      return { model, provider, path, effort };
    return this.catalogs.launch(
      rpc,
      { model: model ? { provider: provider ?? '', path, model } : undefined, effort },
      cwd,
    );
  }

  private async join(rev: number, followOnly = false) {
    this.ensure(rev);
    if (this.state.joined && this.id) return { threadId: this.id };
    // A tap just as the idle timer fires must not race our own unsubscribe.
    if (this.releasing?.rpc === this.rpc) {
      await this.releasing.done;
      this.ensure(rev);
    }
    const id = this.id;
    const rpc = this.rpc;
    const oldActivity = this.activity;
    const beforeStatus = this.statusVersion;
    const beforeClose = this.closedVersion;
    let result: Runtime;
    let expected: ResolvedModel = {};
    if (this.temporary && id) throw new Error('临时侧边会话已结束，请返回主会话重新提问。');
    if (this.isSide && !id) {
      expected = await this.launchModel(rpc, this.state.sideOf);
      this.ensure(rev);
      result = await rpc.call<Runtime>('thread/fork', {
        threadId: this.state.sideOf!.id,
        ...(this.temporary ? { ephemeral: true } : { attachToSource: true }),
        excludeTurns: true,
        ...launchPermission(this.state.permission ?? 'read'),
        developerInstructions: sideInstructions(this.state.sideOf!.id),
        ...modelParams(expected),
        config: { ...quickRelease, ...modelConfig(expected) },
      });
    } else if (id) {
      for (let attempt = 0; ; attempt++) {
        this.ensure(rev);
        const remote = await readThread(rpc, id);
        this.ensure(rev);
        if (!followOnly && this.state.provider && this.state.provider !== remote.modelProvider)
          throw new Error('会话的提供方已变化，请重新打开会话。');
        if (followOnly && (!active(remote) || !this.state.running)) {
          if (!active(remote) && this.state.running) {
            this.change({ thread: remote, running: false, turnId: undefined });
          }
          throw new Error('这轮任务已经结束，请刷新查看最新回复。');
        }
        const cold = remote.status?.type === 'notLoaded';
        expected =
          cold && this.catalogs
            ? await this.catalogs.history(rpc, remote, this.state.catalogPath)
            : { provider: remote.modelProvider, model: remote.model ?? undefined };
        this.ensure(rev);
        try {
          result = await rpc.call<Runtime>('thread/resume', {
            threadId: id,
            excludeTurns: true,
            // Passing a provider or effort alone can reset the persisted model.
            ...(cold
              ? { config: { ...quickRelease, ...modelConfig({ path: expected.path }) } }
              : {}),
          });
          break;
        } catch (error) {
          // Unsubscribe can be acknowledged while app-server still unloads the
          // thread. Only repeat an explicitly rejected resume, never a turn.
          if (
            followOnly ||
            attempt >= 5 ||
            !(error instanceof RpcError) ||
            !/is closing; retry thread\/resume after the thread is closed/i.test(error.message)
          )
            throw error;
          await new Promise<void>((resolve) => setTimeout(resolve, 60 * 2 ** attempt));
        }
      }
    } else {
      expected = await this.launchModel(rpc);
      this.ensure(rev);
      result = await rpc.call<Runtime>('thread/start', {
        cwd: this.state.cwd,
        dynamicTools: threadTools,
        config: { ...quickRelease, ...modelConfig(expected) },
        ...launchPermission(this.state.permission),
        ...modelParams(expected),
        ...(expected.model ? { allowProviderModelFallback: false } : {}),
      });
    }
    const fresh = result.thread.id;
    if (
      !fresh ||
      this.dead ||
      rev !== this.revision ||
      this.paused ||
      (id && (fresh !== id || (followOnly && beforeClose !== this.closedVersion))) ||
      (this.isSide && fresh === this.state.sideOf!.id)
    ) {
      if (fresh && fresh !== this.state.sideOf?.id)
        void rpc.call('thread/unsubscribe', { threadId: fresh }, 2000).catch(ignored);
      throw new ConnectionError('closed');
    }
    if (this.isSide) {
      const wrongParent = this.temporary
        ? !result.thread.ephemeral
        : result.thread.ephemeral || result.thread.attachedToThreadId !== this.state.sideOf!.id;
      const wrongMode =
        !id &&
        result.sandbox?.type !==
          permissionOption(this.state.permission ?? 'read').sandboxPolicy.type;
      if (wrongParent || wrongMode) {
        void rpc.call('thread/unsubscribe', { threadId: fresh }, 2000).catch(ignored);
        throw new Error('远端没有按指定的权限或保存方式创建侧边会话，问题未发送。');
      }
    }
    try {
      if (!followOnly) checkModel(expected, result);
      if (
        !id &&
        !this.isSide &&
        this.state.permission &&
        result.sandbox?.type !== permissionOption(this.state.permission).sandboxPolicy.type
      )
        throw new Error('远端未应用所选权限，消息未发送。');
    } catch (e) {
      void rpc.call('thread/unsubscribe', { threadId: fresh }, 2000).catch(ignored);
      throw e;
    }
    // A status or completion push can win the race with a slow resume.
    // Never restore an active turn from the older response.
    this.adopt(
      result,
      !!id &&
        beforeClose === this.closedVersion &&
        (beforeStatus !== this.statusVersion || oldActivity !== this.activity),
    );
    if (expected.path) {
      this.change({ catalogPath: expected.path });
      await this.catalogs?.remember(fresh, expected);
      this.ensure(rev);
    }
    if (id) {
      const running = this.state.running;
      if (running) void this.updateQueue();
      // A desktop process can advance even an idle chat without emitting
      // notifications on this link. Reconcile before sending a new turn.
      // A late snapshot must never overwrite live deltas from this subscription.
      const [turn, page] = await Promise.all([
        running ? currentTurn(rpc, id).catch(() => undefined) : undefined,
        history(rpc, id).catch(() => undefined),
      ]);
      this.ensure(rev);
      if (this.activity === oldActivity && page) {
        const overlap = this.timeline.reconcile(page.entries, !!page.older);
        this.change({ rows: this.timeline.rows, older: overlap ? this.state.older : page.older });
      }
      if (turn?.status === 'inProgress' && this.state.running && this.completedTurn !== turn.id)
        this.change({ turnId: turn.id });
    }
    this.ensure(rev);
    return { threadId: fresh, source: expected.sourceModels ? expected : undefined };
  }

  // Writes on a given chat are serialized. No automatic retry, including when
  // the transport drops after a server accepted a request but before its reply.
  private async operation<T>(body: (rev: number) => Promise<T>) {
    if (this.state.busy || this.dead || this.paused || this.state.loading) return;
    const rev = this.revision;
    this.cancelRelease();
    clearTimeout(this.polling);
    this.uncertain = false;
    this.reading++;
    this.change({ busy: true, error: undefined, hint: undefined });
    try {
      if (this.following) await this.following;
      this.ensure(rev);
      return await body(rev);
    } catch (error) {
      if (rev === this.revision && !this.dead) {
        this.uncertain = error instanceof ConnectionError;
        this.change({
          pending: undefined,
          error: message(error) + (this.uncertain ? ' 请核对远端记录，消息不会自动重发。' : ''),
        });
      }
    } finally {
      if (rev === this.revision) {
        this.change({ busy: false });
        this.releaseWhenIdle();
        this.schedulePoll();
      }
    }
  }

  send(text: string, action: 'steer' | 'queue' = 'steer') {
    return this.submit(text, action);
  }

  // Use the parent's normal write lock without consuming its unsent draft, attachments
  // or next-turn overrides. No retry or conversion of a stale steer into a new turn.
  sendFromSide(prompt: string, source: Chat, request: Request) {
    const parent = this.id,
      side = source.id,
      expected = this.state.turnId,
      wasRunning = this.state.running;
    if (
      !parent ||
      !side ||
      this.isSide ||
      source.snapshot().sideOf?.id !== parent ||
      source.temporary
    )
      return;
    const originId = source.snapshot().turnId;
    if (
      !source.accepts(request) ||
      !request.params.turnId ||
      (originId && originId !== request.params.turnId)
    )
      throw new Error('侧聊来源或轮次已变化，未发送。');
    return this.operation(async (rev) => {
      const { threadId } = await this.join(rev);
      const [child, origin, last] = await Promise.all([
        readThread(this.rpc, side),
        currentTurn(this.rpc, side),
        currentTurn(this.rpc, parent),
      ]);
      this.ensure(rev);
      if (
        threadId !== parent ||
        child.attachedToThreadId !== parent ||
        child.ephemeral ||
        !source.accepts(request) ||
        origin?.id !== request.params.turnId ||
        origin?.status !== 'inProgress'
      )
        throw new Error('侧聊来源或轮次已变化，未发送。');
      const params = { threadId, input: buildInput(prompt, []), clientUserMessageId: this.uuid() };
      if (this.state.requests.length || this.pendingInput || this.state.proposal)
        throw new Error('主会话正在等待答复，未发送。');
      if (
        (expected && expected !== last?.id) ||
        (this.state.turnId && this.state.turnId !== last?.id)
      )
        throw new Error('主会话轮次已变化，未发送。');
      if (last?.status === 'inProgress') {
        return this.rpc.call<{ turnId: string }>('turn/steer', {
          ...params,
          expectedTurnId: last.id,
        });
      }
      if (wasRunning || this.state.running) throw new Error('主会话轮次已变化，未发送。');
      const { turn } = await this.rpc.call<{ turn: Turn }>('turn/start', params);
      this.ensure(rev);
      if (this.completedTurn !== turn.id && !this.state.turnId) this.started(turn);
      return { turnId: turn.id };
    });
  }

  decidePlan(proposal: Proposal, choice: PlanChoice) {
    const visible = this.state.proposal;
    if (
      this.state.running ||
      this.state.requests.length ||
      !visible ||
      visible.key !== proposal.key ||
      visible.text !== proposal.text
    )
      return Promise.resolve(undefined);
    const text = choice.kind === 'implement' ? '请按上面的计划实施。' : choice.text.trim();
    return this.submit(text, 'steer', { kind: 'plan', proposal, choice });
  }

  answerAsync(batch: AsyncInput, values: Record<string, string>) {
    const current = this.pendingInput;
    if (
      this.state.requests.length ||
      current?.key !== batch.key ||
      current.questions.length !== batch.questions.length ||
      current.questions.some(
        (q, i) => q.id !== batch.questions[i]?.id || q.question !== batch.questions[i]?.question,
      )
    )
      return Promise.resolve(undefined);
    return this.submit(asyncReply(batch, values), 'steer', { kind: 'answers', batch });
  }

  private async submit(text: string, action: 'steer' | 'queue', followUp?: FollowUp) {
    const attachments = followUp ? [] : this.state.attachments;
    if (!text.trim() && !attachments.length) return;
    const draft = this.state.draft;
    const permission = this.state.permission;
    const newSide = this.isSide && !this.id && !this.temporary;
    const wasRunning = this.state.running;
    if (action === 'queue' && !wasRunning) {
      this.showError(new Error('当前轮次已结束，请确认后重新发送。'));
      return;
    }
    const expected = this.state.turnId;
    return this.operation(async (rev) => {
      const existing = !!this.id;
      const { threadId, source } = await this.join(rev);
      this.ensure(rev);
      let effort = this.state.effort;
      if (existing && !wasRunning && (this.state.model || effort) && this.catalogs) {
        // turn/start inherits the previous effort if omitted, even across
        // models with incompatible levels. Recheck the picker choice on send.
        const { thread, model, catalogPath, serverModel } = this.state;
        const target = model || serverModel;
        if (!thread?.modelProvider || !target)
          throw new Error('无法确认会话模型，请重新打开会话。');
        const current = source ?? (await this.catalogs.history(this.rpc, thread, catalogPath));
        effort = await choiceEffort(this.rpc, current, target, effort);
        this.ensure(rev);
      }
      if (followUp) {
        // A plan decision isn't a JSON-RPC approval. Make sure the desktop
        // hasn't answered, started another turn or replaced the proposal.
        const activity = this.activity;
        const page = await history(this.rpc, threadId);
        const latest = page.latest ?? (await currentTurn(this.rpc, threadId));
        this.ensure(rev);
        try {
          verifyTarget(followUp, latest, page.entries, this.state.running);
        } catch (error) {
          if (activity === this.activity && !this.state.running) {
            const merged = this.timeline.reconcile(page.entries, !!page.older);
            this.change({
              rows: this.timeline.rows,
              older: merged ? this.state.older : page.older,
              proposal: pendingPlan(this.timeline.rows, latest),
            });
          }
          throw error;
        }
        if (this.state.requests.length) throw new Error('请先处理新收到的请求。');
      }
      const input = buildInput(text, attachments);
      const clientUserMessageId = this.uuid();
      const params = { threadId, input, clientUserMessageId };
      if (this.onSideInput && !this.temporary && (!wasRunning || action === 'queue')) {
        // Register before the server can request a tool, even if we disconnect
        // before turn/start returns. Storage failure must not block chat.
        await this.onSideInput(threadId, clientUserMessageId).catch(ignored);
        this.ensure(rev);
      }
      if (wasRunning !== this.state.running || (expected && expected !== this.state.turnId)) {
        throw new Error('远端轮次已变化，请核对后再发送。');
      }
      if (this.state.running) {
        if (action === 'queue') {
          const result = await this.rpc.call<{ queuedSubmission: QueueEntry }>(
            'thread/queue/add',
            params,
          );
          this.ensure(rev);
          this.queueRevision++;
          if (!this.state.queue.some((entry) => entry.id === result.queuedSubmission.id)) {
            this.change({ queue: [...this.state.queue, result.queuedSubmission] });
          }
        } else {
          if (!this.state.turnId) throw new Error('尚未取得当前轮次，请刷新再试。');
          await this.rpc.call('turn/steer', { ...params, expectedTurnId: this.state.turnId });
        }
      } else {
        const { model, serverModel, serverEffort, fast } = this.state;
        const mode =
          followUp?.kind === 'plan'
            ? followUp.choice.kind === 'implement'
              ? 'default'
              : 'plan'
            : this.state.mode;
        const settings: Params = { ...turnPermission(permission) };
        if (mode) {
          if (!model && !serverModel) throw new Error('请先选择模型。');
          settings.collaborationMode = {
            mode,
            settings: {
              model: model || serverModel,
              reasoning_effort: effort || serverEffort || null,
              developer_instructions: null,
            },
          };
        } else {
          if (model) settings.model = model;
          if (effort) settings.effort = effort;
        }
        if (fast !== undefined) settings.serviceTierForTurn = fast ? 'priority' : 'default';
        const preview =
          followUp?.kind === 'answers'
            ? '发送回答…'
            : text.trim() || attachments[0]?.name || '图片';
        this.change({ pending: preview });
        const { turn } = await this.rpc.call<{ turn: Turn }>('turn/start', {
          ...params,
          ...settings,
        });
        this.ensure(rev);
        if (this.completedTurn !== turn.id && !this.state.turnId) this.started(turn);
        if (this.state.thread && !this.state.thread.preview)
          this.change({ thread: { ...this.state.thread, preview: preview.slice(0, 120) } });
        if (followUp?.kind === 'plan') this.change({ mode });
        if (permission) this.change({ permission: undefined });
        if (model || effort) {
          const selected = model || this.state.serverModel;
          const applied = effort ?? this.state.serverEffort;
          this.change({
            model: undefined,
            effort: undefined,
            serverModel: selected,
            serverEffort: applied,
            thread: { ...this.state.thread!, model: selected, reasoningEffort: applied },
          });
        }
        if (newSide) {
          const name = preview.replace(/\s+/g, ' ').slice(0, 72);
          // Naming is best effort after the message was acknowledged. A failure
          // here must never turn a successful send into a retry.
          this.change({ thread: { ...this.state.thread!, name } });
          void this.rpc.call('thread/name/set', { threadId, name }).catch(ignored);
        }
      }
      this.ensure(rev);
      if (followUp?.kind === 'answers')
        for (const q of followUp.batch.questions) this.submitted.add(q.id);
      this.change({
        draft: !followUp && this.state.draft === draft ? '' : this.state.draft,
        attachments: this.state.attachments.filter((a) => !attachments.includes(a)),
        pending: undefined,
      });
      return true;
    });
  }

  stop() {
    const expected = this.state.turnId;
    if (!this.state.running || !expected) {
      this.showError(new Error('正在确认远端轮次，请稍后再试。'));
      return Promise.resolve(undefined);
    }
    return this.operation(async (rev) => {
      const { threadId } = await this.join(rev, true);
      this.ensure(rev);
      const turnId = this.state.turnId;
      if (!turnId || expected !== turnId) throw new Error('远端轮次已变化，未中断其他任务。');
      await this.rpc.call('turn/interrupt', { threadId, turnId });
      return true;
    });
  }

  async fork() {
    const id = this.id;
    if (!id || this.isSide) return;
    return this.operation(async (rev) => {
      const rpc = this.rpc;
      const expected = await this.launchModel(rpc, this.state.thread);
      this.ensure(rev);
      const result = await rpc.call<Runtime>('thread/fork', {
        threadId: id,
        excludeTurns: true,
        ...modelParams(expected),
        config: { ...quickRelease, ...modelConfig(expected) },
      });
      if (this.dead || this.paused || rev !== this.revision) {
        void rpc.call('thread/unsubscribe', { threadId: result.thread.id }).catch(ignored);
        return;
      }
      try {
        checkModel(expected, result);
        if (expected.path) await this.catalogs?.remember(result.thread.id, expected);
        this.ensure(rev);
        return result;
      } catch (e) {
        void rpc.call('thread/unsubscribe', { threadId: result.thread.id }).catch(ignored);
        throw e;
      }
    });
  }

  async action(kind: 'compact' | 'review' | 'rename' | 'goal', arg: string) {
    if (!this.id || (this.isSide && (this.temporary || !['compact', 'rename'].includes(kind))))
      return;
    return this.operation(async (rev) => {
      const id = this.id!;
      if (kind === 'rename') {
        if (!arg.trim()) throw new Error('请填写会话标题。');
        await this.rpc.call('thread/name/set', { threadId: id, name: arg });
        this.ensure(rev);
        this.change({ thread: { ...this.state.thread!, name: arg } });
      } else if (kind === 'goal' && !arg) {
        const result = await this.rpc.call<{ goal?: { objective: string } }>('thread/goal/get', {
          threadId: id,
        });
        this.ensure(rev);
        this.change({
          goal: result.goal?.objective,
          hint: result.goal?.objective || '还没有目标。输入 /goal 和目标内容进行设置。',
        });
      } else {
        const { threadId } = await this.join(rev);
        this.ensure(rev);
        if (kind === 'goal') {
          await this.rpc.call('thread/goal/set', {
            threadId,
            origin: 'user',
            objective: arg,
            status: 'active',
          });
          this.ensure(rev);
          this.change({ goal: arg, hint: '目标已更新' });
        } else {
          if (this.state.running) throw new Error('请等这一轮结束后再执行。');
          if (kind === 'compact') {
            await this.rpc.call('thread/compact/start', { threadId });
            this.ensure(rev);
            this.hint('已请求压缩上下文');
          } else {
            const target = arg
              ? { type: 'baseBranch', branch: arg }
              : { type: 'uncommittedChanges' };
            const { turn } = await this.rpc.call<{ turn: Turn }>('review/start', {
              threadId,
              target,
              delivery: 'inline',
            });
            this.ensure(rev);
            if (this.completedTurn !== turn.id && !this.state.turnId) this.started(turn);
          }
        }
      }
      return true;
    });
  }

  private started(turn: Turn) {
    if (!turn.id || this.completedTurn === turn.id) return;
    if (turn.items?.length) this.timeline.load(entries(turn), 'merge');
    this.change({
      turnId: turn.id,
      running: true,
      proposal: undefined,
      rows: this.timeline.rows,
      pending: turn.items?.length ? undefined : this.state.pending,
      steps: undefined,
    });
  }

  private async updateQueue() {
    const threadId = this.id;
    const rev = this.revision;
    const request = ++this.queueRevision;
    try {
      const { data } = await this.rpc.call<{ data: QueueEntry[] }>('thread/queue/list', {
        threadId,
        limit: 50,
      });
      if (
        rev === this.revision &&
        request === this.queueRevision &&
        threadId === this.id &&
        this.state.joined
      )
        this.change({ queue: data });
    } catch {
      /* A server without the experimental queue can still stream turns. */
    }
  }

  removeQueued(id: string) {
    if (!this.id || !this.state.queue.some((e) => e.id === id)) return;
    return this.operation(async (rev) => {
      const { threadId } = await this.join(rev);
      this.ensure(rev);
      const { deleted } = await this.rpc.call<{ deleted: boolean }>('thread/queue/delete', {
        threadId,
        queuedSubmissionId: id,
      });
      this.ensure(rev);
      if (!deleted) {
        void this.updateQueue();
        throw new Error('队列已变化，这条消息可能已经开始处理。');
      }
      this.queueRevision++;
      this.change({ queue: this.state.queue.filter((e) => e.id !== id) });
      return true;
    });
  }

  notice(event: Notice) {
    const { method, params: p } = event;
    if (!this.id || this.dead || this.paused || p.threadId !== this.id) return;
    const turnId = str(p.turnId);
    if (method === 'thread/name/updated') {
      this.change({ thread: { ...this.state.thread!, name: str(p.threadName) } });
      return;
    }
    if (method === 'thread/status/changed') {
      const status = obj(p.status) as Thread['status'];
      if (!status) return;
      this.statusVersion++;
      const running = status.type === 'active';
      const ended = this.state.running && !running;
      this.change({
        thread: { ...this.state.thread!, status },
        running,
        ...(running ? { proposal: undefined } : {}),
        turnId: running ? this.state.turnId : undefined,
      });
      if (ended && !this.state.joined) void this.refresh(true);
      else {
        this.followActive();
        this.schedulePoll();
      }
      this.releaseWhenIdle();
      return;
    }
    if (method === 'thread/closed') {
      this.closedVersion++;
      this.statusVersion++;
      const ended = this.state.running;
      this.change({ joined: false, running: false, turnId: undefined, requests: [], queue: [] });
      if (ended) void this.refresh(true);
      else this.schedulePoll();
      return;
    }
    if (method === 'serverRequest/resolved') {
      this.change({ requests: this.state.requests.filter((q) => q.id !== p.requestId) });
      this.releaseWhenIdle();
      return;
    }
    if (!this.state.joined && !this.state.busy && !this.following) return;
    if (this.timeline.delta(event)) {
      this.activity++;
      if (!this.streamTimer)
        this.streamTimer = setTimeout(() => {
          this.streamTimer = undefined;
          if (this.timeline.flush()) this.change({ rows: this.timeline.rows });
        }, 40);
      return;
    }
    switch (method) {
      case 'turn/started': {
        this.activity++;
        this.started(p.turn as Turn);
        break;
      }
      case 'turn/completed': {
        this.activity++;
        const turn = p.turn as Turn;
        if (!turn?.id) break;
        this.completedTurn = turn.id;
        this.timeline.finish(turn);
        const current = !this.state.turnId || this.state.turnId === turn.id;
        this.change({
          rows: this.timeline.rows,
          requests: this.state.requests.filter((q) => q.params.turnId !== turn.id),
          ...(current && this.state.hint === sideObserverHint ? { hint: undefined } : {}),
          ...(current
            ? {
                turnId: undefined,
                running: false,
                steps: undefined,
                pending: undefined,
                proposal: pendingPlan(this.timeline.rows, turn),
              }
            : {}),
        });
        this.releaseWhenIdle();
        break;
      }
      case 'item/started':
      case 'item/completed': {
        this.activity++;
        const item = obj(p.item);
        this.timeline.item(turnId, item, method === 'item/completed');
        this.change({
          rows: this.timeline.rows,
          ...(this.state.hint === sideObserverHint &&
          method === 'item/completed' &&
          item.type === 'dynamicToolCall' &&
          str(item.tool).endsWith('send_message_to_thread')
            ? { hint: undefined }
            : {}),
          ...(item.type === 'userMessage' ? { pending: undefined } : {}),
        });
        break;
      }
      case 'thread/queue/changed':
        void this.updateQueue();
        break;
      case 'thread/goal/updated':
        this.change({ goal: str(obj(p.goal).objective) });
        break;
      case 'thread/goal/cleared':
        this.change({ goal: undefined });
        break;
      case 'thread/tokenUsage/updated': {
        const usage = usageFrom(p.tokenUsage);
        if (usage) this.change(usage);
        break;
      }
      case 'thread/settings/updated': {
        const updates = settingsFrom(p.threadSettings);
        this.change({
          ...updates,
          thread: {
            ...this.state.thread!,
            ...(updates.serverModel ? { model: updates.serverModel } : {}),
            ...('serverEffort' in updates ? { reasoningEffort: updates.serverEffort } : {}),
          },
        });
        break;
      }
      case 'turn/plan/updated':
        this.change({
          steps: arr(p.plan)
            .map(obj)
            .map((s) => ({ step: str(s.step), status: str(s.status) })),
        });
        break;
      case 'error':
        if (!p.willRetry) this.change({ error: str(obj(p.error).message) || '远端运行失败。' });
        break;
    }
  }

  accepts(request: Request) {
    return (
      !this.dead &&
      !this.paused &&
      !!this.id &&
      request.params.threadId === this.id &&
      (this.state.joined || this.state.busy || !!this.following)
    );
  }
  request(request: Request) {
    if (!this.accepts(request)) return false;
    if (!supported(request)) {
      this.hint('这个请求需要在桌面端处理。');
      return false;
    }
    if (!this.state.requests.some((r) => r.id === request.id))
      this.change({ requests: [...this.state.requests, request] });
    return true;
  }
  respond(request: Request, result: unknown) {
    if (
      !this.state.requests.includes(request) ||
      this.dead ||
      this.paused ||
      request.params.threadId !== this.id
    )
      return;
    try {
      this.rpc.reply(request.id, result);
      this.change({ requests: this.state.requests.filter((q) => q !== request) });
      this.releaseWhenIdle();
      return true;
    } catch (error) {
      this.showError(error);
    }
  }

  // Only already active work needs a subscriber in the background. Do not
  // poll idle chats. Pending user decisions still require a real response.
  background(wait: BackgroundDelay) {
    if (this.dead || this.paused) return;
    this.backgroundDelay = wait;
    clearTimeout(this.polling);
    this.followActive();
    this.releaseWhenIdle();
  }

  private cancelRelease() {
    clearTimeout(this.releaseTimer);
    return ++this.releaseRevision;
  }
  private releaseWhenIdle() {
    const ticket = this.cancelRelease();
    if (
      this.dead ||
      this.paused ||
      // A temporary side cannot resume after release. Keep it interactive
      // while visible, but let it finish and detach in the background.
      (this.temporary && !this.backgroundDelay) ||
      !this.state.joined ||
      this.state.running ||
      this.state.busy ||
      this.state.requests.length
    )
      return;
    const release = () => {
      if (ticket !== this.releaseRevision || !this.state.joined) return;
      if (!this.state.running && !this.state.busy && !this.state.requests.length) {
        this.unsubscribe();
        if (this.backgroundDelay) return;
        // A remote turn can finish during resume, before any of its item
        // events reach this client. Catch up once, without staying subscribed.
        if (
          this.state.rows.some((row) => row.live) ||
          this.state.rows.at(-1)?.turnId !== this.completedTurn
        )
          void this.refresh(true);
      }
    };
    // React Native suspends JS timers when the Android Activity is paused.
    if (this.backgroundDelay) void this.backgroundDelay(1250).then(release, release);
    else this.releaseTimer = setTimeout(release, 1250);
  }

  private unsubscribe() {
    const id = this.id;
    if (!this.state.joined || !id) return;
    const rpc = this.rpc;
    const done = rpc.call('thread/unsubscribe', { threadId: id }, 3000).then(ignored, ignored);
    this.releasing = { rpc, done };
    void done.then(() => {
      if (this.releasing?.done === done) this.releasing = undefined;
    });
    this.change({ joined: false, requests: [], queue: [] });
    this.schedulePoll();
  }

  suspend() {
    this.paused = true;
    this.backgroundDelay = undefined;
    this.revision++;
    this.following = undefined;
    clearTimeout(this.polling);
    this.cancelRelease();
    clearTimeout(this.streamTimer);
    this.streamTimer = undefined;
    this.timeline.freeze();
    this.unsubscribe();
    if (this.state.busy) this.uncertain = true;
    this.change({
      busy: false,
      loading: false,
      paging: false,
      pending: undefined,
      proposal: undefined,
      rows: this.timeline.rows,
      requests: [],
      queue: [],
      turnId: undefined,
      ...(this.temporary ? { running: false, steps: undefined } : {}),
      ...(this.state.busy ? { error: '连接中断。请核对远端历史，消息不会自动重发。' } : {}),
    });
  }

  resume(rpc: Call) {
    if (this.dead) return;
    if (this.backgroundDelay && rpc === this.rpc) {
      // A retained subscription already has the live turn and any outstanding
      // approval requests. Refresh only a chat we released while idle.
      this.backgroundDelay = undefined;
      if (this.closed) this.hint('临时侧聊已结束，可复制内容后返回主会话。');
      else if (!this.state.joined) void this.refresh(true);
      this.releaseWhenIdle();
      return;
    }
    this.backgroundDelay = undefined;
    this.rpc = rpc;
    this.paused = false;
    if (this.temporary && this.id) {
      this.hint('临时会话已断开，可复制内容后返回主会话。');
      return;
    }
    void this.refresh();
  }
  dispose() {
    if (this.dead) return;
    this.suspend();
    this.dead = true;
    this.listeners.clear();
  }
}

export function summary(chat: Chat) {
  const state = chat.snapshot();
  return state.sideOf
    ? state.thread?.name || (chat.temporary ? '临时侧聊' : '侧边会话')
    : title(state.thread);
}
