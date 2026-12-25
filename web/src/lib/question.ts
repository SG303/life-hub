/** Server format of a message sent with «Agent fragen»: the question, then the attached snapshot. */
const CONTEXT_MARK = '\n\n---\n[Kontext: ';

/** Splits a user message into the question and the snapshot that was sent along with it. */
export function splitQuestion(content: string): { question: string; context: string } {
  const at = content.indexOf(CONTEXT_MARK);
  return at < 0 ? { question: content, context: '' } : { question: content.slice(0, at), context: content.slice(at + 6) };
}

/** Longer messages are set in text size: a headline of ten lines is hard to read. */
export function isHeadline(question: string): boolean {
  return question.length <= 160 && question.split('\n').length <= 3;
}
