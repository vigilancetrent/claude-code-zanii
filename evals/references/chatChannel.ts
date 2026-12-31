import { chatChannel } from '../hard/chatChannel'
import type { Reference } from './types'

const { files } = chatChannel

export const chatChannelReference: Reference = {
  files: {
    'docs/channels.md': `${files['docs/channels.md']}| chat | # or @ and a name | 200 | 5 | 0 | waits | yes |\n`,
    'src/channels/chat.js': `import { shorten } from '../shorten.js'

const MAX_LENGTH = 200

export const chat = {
  isAddress: text => /^[#@][a-z0-9_-]{2,30}$/.test(text),
  render: ({ subject, text }) => ({ body: shorten((subject ? '*' + subject + '* ' : '') + text, MAX_LENGTH, '…') }),
}
`,
    'src/channels/index.js': files['src/channels/index.js']
      .replace(
        'import { email }',
        "import { chat } from './chat.js'\nimport { email }",
      )
      .replace('{ email, sms, push }', '{ email, sms, push, chat }'),
    'src/shorten.js': `export function shorten(text, length, mark = '...') {
  return text.length <= length ? text : text.slice(0, length - mark.length) + mark
}
`,
    'src/limits.js': files['src/limits.js'].replace(
      'push: 10',
      'push: 10, chat: 5',
    ),
    'src/fallback.js': files['src/fallback.js'].replace(
      "'push', 'sms'",
      "'push', 'chat', 'sms'",
    ),
    'src/preferences.js': files['src/preferences.js']
      .replace('push: 4 }', 'push: 4, chat: 16 }')
      .replace('push: true, marketing', 'push: true, chat: false, marketing')
      .replace(
        'push: Boolean(bits & 4),',
        'push: Boolean(bits & 4), chat: Boolean(bits & BITS.chat),',
      ),
    'src/digest.js': files['src/digest.js'].replace(
      "channel === 'email'",
      "channel === 'email' || channel === 'chat'",
    ),
    'src/texts.js': files['src/texts.js']
      .replace("'Push message'", "'Push message', chat: 'Chat'")
      .replace("'Mitteilung'", "'Mitteilung', chat: 'Unterhaltung'"),
    'src/costs.js': files['src/costs.js'].replace(
      "    case 'push':",
      "    case 'push':\n    case 'chat':",
    ),
    'src/transfer.js': files['src/transfer.js'].replace(
      "push: 'p'",
      "push: 'p', chat: 'c'",
    ),
    'src/report.js': files['src/report.js'].replace(
      'push: { count: 0, cents: 0 } }',
      'push: { count: 0, cents: 0 }, chat: { count: 0, cents: 0 } }',
    ),
    'test/center.test.js': files['test/center.test.js'].replace(
      "'Push message: 0, 0 cents'",
      "'Push message: 0, 0 cents', 'Chat: 0, 0 cents'",
    ),
  },
  wrong: [
    {
      name: 'takes the bit that is already used for marketing',
      edits: [
        { file: 'src/preferences.js', find: 'chat: 16 }', put: 'chat: 8 }' },
      ],
    },
    {
      name: 'forgets the report, which leaves unknown channels out without an error',
      edits: [
        {
          file: 'src/report.js',
          find: ', chat: { count: 0, cents: 0 }',
          put: '',
        },
      ],
    },
  ],
}
