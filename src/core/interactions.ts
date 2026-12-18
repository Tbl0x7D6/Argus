import { arr, obj, str, type Entry, type Turn } from './history';
import type { Params } from './rpc';
import type { Row } from './timeline';
import type { questions } from './approvals';

export type InputQuestion = ReturnType<typeof questions>[number];
export type AsyncInput = { key: string; turnId: string; questions: InputQuestion[] };
export type Proposal = { key: string; turnId: string; text: string };
export type PlanChoice = { kind: 'implement' } | { kind: 'feedback'; text: string };
export type FollowUp =
  { kind: 'plan'; proposal: Proposal; choice: PlanChoice } | { kind: 'answers'; batch: AsyncInput };

export function suggested(label: string) {
  const text = label.replace(/\s*[(（](?:recommended|推荐)[)）]\s*$/i, '').trim();
  return { text: text || label, recommended: !!text && text !== label.trim() };
}

// A regular server request has a JSON-RPC id. An async agent message instead
// identifies each question by its tool call id and original, zero-based index.
export function asyncInput(turnId: string, item: Params): AsyncInput | undefined {
  const id = str(item.id);
  if (!id || item.delivery !== 'async' || !Array.isArray(item.questions)) return;
  const questions = item.questions.map((q: unknown, index) => {
    const { title, options } = obj(q);
    return {
      id: JSON.stringify(['request_user_input_async', id, index]),
      header: '',
      question: str(title),
      options: arr(options)
        .map(str)
        .filter(Boolean)
        .map((label) => ({ label, description: '' })),
      allowOther: true,
      secret: false,
    };
  });
  if (!questions.length || questions.some((q) => !q.question.trim())) return;
  return { key: turnId + '/' + id, turnId, questions };
}

type Answer = { questionItemId: string; question: string; answer: string };
const prefix = '<send_user_message_question_reply>';
const suffix = '</send_user_message_question_reply>';
export function asyncReply(batch: AsyncInput, values: Record<string, string>) {
  const rows = batch.questions.map(({ id, question }) => {
    const answer = values[id]?.trim();
    if (!answer) throw new Error('请回答所有问题。');
    return { questionItemId: id, question, answer };
  });
  // Keep user-supplied tags inside the JSON payload.
  return prefix + '\n' + JSON.stringify(rows).replace(/</g, '\\u003c') + '\n' + suffix;
}

export function readAnswers(text: string): Answer[] | undefined {
  if (!text.trimStart().startsWith(prefix)) return;
  const full = text.trim();
  if (!full.endsWith(suffix)) return;
  try {
    const list = arr(JSON.parse(full.slice(prefix.length, -suffix.length)));
    if (!list.length) return;
    const answers: Answer[] = [];
    for (const entry of list) {
      const row = obj(entry);
      const questionItemId = str(row.questionItemId);
      const id = arr(JSON.parse(questionItemId));
      if (
        id.length !== 3 ||
        id[0] !== 'request_user_input_async' ||
        !str(id[1]) ||
        !Number.isSafeInteger(id[2]) ||
        Number(id[2]) < 0 ||
        !str(row.question) ||
        !str(row.answer)
      )
        return;
      answers.push({
        questionItemId: JSON.stringify(id),
        question: str(row.question),
        answer: str(row.answer),
      });
    }
    return answers;
  } catch {
    return;
  }
}

export function answeredIds(content: unknown) {
  return arr(content).flatMap(
    (part) => readAnswers(str(obj(part).text))?.map((a) => a.questionItemId) ?? [],
  );
}

// Older turns remain readable, but only a question from the latest turn
// belongs in the composer. Other devices can have already replied to it.
export function pendingInput(rows: Row[], submitted: ReadonlySet<string>): AsyncInput | undefined {
  const latest = rows.at(-1)?.turnId;
  const answered = new Set(submitted);
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.turnId !== latest) break;
    if (row.answered) for (const id of row.answered) answered.add(id);
    if (!row.input || row.live) continue;
    const qs = row.input.questions.filter((q) => !answered.has(q.id));
    if (qs.length) return { ...row.input, questions: qs };
  }
}

export function pendingPlan(rows: Row[], last: Turn | undefined): Proposal | undefined {
  if (last?.status !== 'completed' || rows.at(-1)?.turnId !== last.id) return;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.turnId !== last.id || row.kind === 'user' || row.kind === 'error') break;
    if (row.kind === 'plan') {
      if (row.confirmed && row.text.trim())
        return { key: row.key, turnId: row.turnId, text: row.text };
      break;
    }
  }
}

export function planOnPage(entries: Entry[]) {
  const id = entries.at(-1)?.turnId;
  return entries.some((e) => e.turnId === id && e.item.type === 'plan');
}

export function verifyTarget(
  action: FollowUp,
  last: Turn | undefined,
  page: Entry[],
  running: boolean,
) {
  const stale = () => new Error('远端已更新，请核对最新消息后再操作。');
  if (action.kind === 'plan') {
    const { proposal } = action;
    const current = page
      .slice()
      .reverse()
      .find((e) => e.item.type === 'plan' && e.turnId === last?.id);
    if (
      running ||
      !current ||
      last?.status !== 'completed' ||
      last.id !== proposal.turnId ||
      proposal.key !== current.turnId + '/' + str(current.item.id) ||
      proposal.text !== current.item.text
    )
      throw stale();
    return;
  }
  const batch = action.batch;
  if (!last || last.id !== batch.turnId || last.status !== (running ? 'inProgress' : 'completed'))
    throw stale();
  const ids = new Set(batch.questions.map((q) => q.id));
  if (
    page.some(
      (e) => e.item.type === 'userMessage' && answeredIds(e.item.content).some((id) => ids.has(id)),
    )
  )
    throw stale();
}
