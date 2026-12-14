export type BotExpression =
  | 'idle'
  | 'sleeping'
  | 'thinking'
  | 'working'
  | 'waiting'
  | 'success'
  | 'error';

export const BOT_EXPRESSIONS: readonly BotExpression[] = [
  'idle',
  'sleeping',
  'thinking',
  'working',
  'waiting',
  'success',
  'error',
];

export const BOT_EXPRESSION_LABELS: Record<BotExpression, string> = {
  idle: 'Resting',
  sleeping: 'Sleeping',
  thinking: 'Thinking',
  working: 'Working',
  waiting: 'Waiting for approval',
  success: 'Completed',
  error: 'Error',
};

export function isAnimatedExpression(expression: BotExpression): boolean {
  return expression === 'thinking' || expression === 'working';
}

export function getBotExpressionLabel(expression: BotExpression): string {
  return BOT_EXPRESSION_LABELS[expression];
}

// Exact 25x25 face paths from approved B.01 artwork (docs/buckets/v2-b01/index.html)
export const EXPRESSION_FACE_PATHS = {
  idleEyes: 'M8 11H10.5V13.5H8ZM14.5 11H17V13.5H14.5Z',
  sleeping:
    'M7 12H8V13H10V12H11V13.5H10V14H8V13.5H7ZM14 12H15V13H17V12H18V13.5H17V14H15V13.5H14ZM11 16H14V17H11Z',
  thinkingEyes: 'M9 10H11.5V12.5H9ZM15.5 10H18V12.5H15.5Z',
  thinkingMouth: 'M12 15H14V16H12ZM14 14H15V15H14Z',
  workingBrowsAndMouth: 'M8 10H11V11H8ZM11 16H14V17H11ZM14 10H17V11H14Z',
  workingEyes: 'M8 12H10V14H8ZM15 12H17V14H15Z',
  waitingInk:
    'M8 10.5H10.5V13.5H8ZM14.5 10.5H17V13.5H14.5ZM11 15H14V17H13V18H12V17H11Z',
  waitingGlint: 'M8 10.5H8.75V11.25H8ZM14.5 10.5H15.25V11.25H14.5Z',
  success:
    'M7 12H8V13H7ZM8 11H10V12H8ZM10 12H11V13H10ZM10 15H11V16H10ZM11 16H14V17H11ZM14 12H15V13H14ZM14 15H15V16H14ZM15 11H17V12H15ZM17 12H18V13H17Z',
  error:
    'M8 10H9V11H8ZM8 12H9V13H8ZM9 11H10V12H9ZM10 10H11V11H10ZM10 12H11V13H10ZM10 16H11V17H10ZM11 15H14V16H11ZM14 10H15V11H14ZM14 12H15V13H14ZM14 16H15V17H14ZM15 11H16V12H15ZM16 10H17V11H16ZM16 12H17V13H16Z',
} as const;
