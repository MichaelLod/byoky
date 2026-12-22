/**
 * The instruction that stands in for a forced tool choice on a model that
 * rejects one (Claude from Opus and Sonnet 5.5 on, Cohere's reasoning
 * models).
 */
export function forcedToolInstruction(choice: { type: 'any' } | { type: 'tool'; name: string }): string {
  return choice.type === 'tool'
    ? `You must call the ${choice.name} tool in this response. Start your response with that tool call.`
    : 'You must call one of the provided tools in this response. Start your response with a tool call.';
}
