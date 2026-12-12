import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { MarkdownContent } from './MarkdownContent';

it('renders readable headings and tables without loading external images or local links', () => {
  render(<MarkdownContent content={[
    '## Billing',
    'See MEMORY.md and [notes](file:///private).',
    '![tracking](https://example.org/pixel)',
    '',
    '| Due | Total |',
    '| --- | --- |',
    '| Friday | $50 |',
  ].join('\n')} />);
  expect(screen.getByRole('heading', { name: 'Billing' })).toBeInTheDocument();
  expect(screen.getByText(/See memory and/)).toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'Total' })).toBeInTheDocument();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});
