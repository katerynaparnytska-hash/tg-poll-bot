import { Telegraf, Markup } from 'telegraf';
import 'dotenv/config';

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error('❌ BOT_TOKEN is missing in .env');
  process.exit(1);
}

const bot = new Telegraf(token);
const sessions = new Map(); // chatId -> { step, answers, q7NeedsHours, lastJson }

const QUESTIONS = [
  { id: 'q1', type: 'text', text: '1) Область та населений пункт (коротка відповідь).' },
  { id: 'q2', type: 'number_pos', text: '2) Кількість населення, яке обслуговує водоканал, осіб (введіть ціле число > 0).' },
  { id: 'q3', type: 'number_range_0_24', text: '3) Максимальна кількість годин без електрики за останні 7 днів (0–24; приклад: 6).' },
  { id: 'q4', type: 'single', text: '4) Наскільки критичною є залежність від електропостачання зараз? (0 — не критично, 5 — вкрай критично)', options: ['0','1','2','3','4','5'] },
  { id: 'q5', type: 'single', text: '5) Частка ключових об’єктів із резервним живленням (ВНС/КНС/КОС)', options: ['0%','до 25%','26–50%','51–75%','понад 75%'] },
  { id: 'q6', type: 'single', text: '6) Максимальна частка населення, що зазнала перебоїв з водою за останні 7 днів', options: ['0%','до 10%','11–25%','26–50%','понад 50%'] },
  { id: 'q7', type: 'multi', text: '7) Режим водопостачання під час відключень (оберіть усі, що підходять, потім натисніть «Далі»)', options: [
      'Подача за графіком',
      'Вода була відсутня в частині міста',
      'Зниження тиску/дискретна подача',
      'Без змін'
    ]
  },
  { id: 'q8', type: 'multi', text: '8) Інциденти зі стічними водами під час відключень (оберіть усі, що підходять, потім «Далі»)', options: [
      'КНС зупинялися/затоплювалися',
      'КОС не працювали як потрібно',
      'Переповнення мереж/аварійні скидки',
      'Не було'
    ]
  },
];

function getOrCreate(chatId) {
  if (!sessions.has(chatId)) {
    sessions.set(chatId, { step: 0, answers: {}, q7NeedsHours: false, lastJson: null });
  }
  return sessions.get(chatId);
}

function progress(stepIdx) {
  return `Крок ${Math.min(stepIdx + 1, QUESTIONS.length)}/${QUESTIONS.length}`;
}

function singleKeyboard(options, qKey) {
  const rows = options.map((opt, idx) => [Markup.button.callback(opt, `single:${qKey}:${idx}`)]);
  return Markup.inlineKeyboard(rows.concat([[Markup.button.callback('Скасувати', 'cancel')]]));
}

function multiKeyboard(options, qKey, selectedIdxSet = new Set()) {
  const rows = options.map((opt, idx) => {
    const picked = selectedIdxSet.has(idx) ? '✔ ' : '';
    return [Markup.button.callback(picked + opt, `multi:${qKey}:${idx}`)];
  });
  rows.push([
    Markup.button.callback('Далі ▶️', `multi_next:${qKey}`),
    Markup.button.callback('Скасувати', 'cancel')
  ]);
  return Markup.inlineKeyboard(rows);
}

async function askNext(ctx, state) {
  if (state.q7NeedsHours) {
    await ctx.reply('Вкажіть год/добу (коротка відповідь, до 50 символів).');
    return;
  }
  if (state.step >= QUESTIONS.length) {
    const summary = formatSummary(state.answers);
    const json = JSON.stringify(state.answers, null, 2);
    state.lastJson = json;
    await ctx.replyWithMarkdown(summary);
    await ctx.reply('```json\n' + json + '\n```', { parse_mode: 'Markdown' });
    state.step = 0;
    state.answers = {};
    state.q7NeedsHours = false;
    return;
  }
  const q = QUESTIONS[state.step];
  const header = `${progress(state.step)}\n\n${q.text}`;
  if (q.type === 'text' || q.type.includes('number')) {
    await ctx.reply(header, Markup.inlineKeyboard([[Markup.button.callback('Скасувати', 'cancel')]]));
  } else if (q.type === 'single') {
    await ctx.reply(header, singleKeyboard(q.options, q.id));
  } else if (q.type === 'multi') {
    state.answers[q.id] = state.answers[q.id] || [];
    state._multiSelected = new Set((state.answers[q.id] || []).map(val => q.options.indexOf(val)).filter(i => i >= 0));
    await ctx.reply(header, multiKeyboard(q.options, q.id, state._multiSelected));
  }
}

function formatSummary(ans) {
  const v = (k) => ans[k] ?? '—';
  return [
    '*Підсумок відповідей:*',
    `1) ${v('q1')}`,
    `2) ${v('q2')}`,
    `3) ${v('q3')}`,
    `4) ${v('q4')}`,
    `5) ${v('q5')}`,
    `6) ${v('q6')}`,
    `7) ${Array.isArray(v('q7')) ? v('q7').join(', ') : v('q7')}`,
    `7a) Год/добу: ${v('q7_hours')}`,
    `8) ${Array.isArray(v('q8')) ? v('q8').join(', ') : v('q8')}`
  ].join('\n');
}

// Commands
bot.start(ctx => ctx.reply('Вітаю! Це бот для опитування водоканалів.\n/start — почати, /survey — запустити опитування, /cancel — скасувати.'));
bot.command('cancel', ctx => {
  sessions.set(ctx.chat.id, { step: 0, answers: {}, q7NeedsHours: false });
  ctx.reply('Опитування скасовано. Використайте /survey щоб почати знову.');
});
bot.command('survey', ctx => {
  const s = getOrCreate(ctx.chat.id);
  s.step = 0;
  s.answers = {};
  s.q7NeedsHours = false;
  askNext(ctx, s);
});
bot.command('exportjson', ctx => {
  const s = getOrCreate(ctx.chat.id);
  if (s.lastJson) ctx.reply('```json\n' + s.lastJson + '\n```', { parse_mode: 'Markdown' });
  else ctx.reply('Немає збережених відповідей. Почніть опитування командою /survey.');
});

bot.on('callback_query', async (ctx) => {
  const chatId = ctx.chat.id;
  const state = getOrCreate(chatId);
  const data = ctx.callbackQuery.data || '';

  // Скасувати
  if (data === 'cancel') {
    sessions.set(chatId, { step: 0, answers: {}, q7NeedsHours: false });
    await ctx.answerCbQuery('Скасовано');
    try { await ctx.editMessageReplyMarkup(); } catch {}
    await ctx.reply('Опитування скасовано. /survey щоб почати знову.');
    return;
  }

  // ---- SINGLE (radio) ----
  if (data.startsWith('single:')) {
    const [, qKey, idxStr] = data.split(':');
    const idx = Number.parseInt(idxStr, 10);
    const q = QUESTIONS[state.step];

    if (!q || q.id !== qKey || !Array.isArray(q.options) || Number.isNaN(idx) || idx < 0 || idx >= q.options.length) {
      await ctx.answerCbQuery(); 
      return;
    }

    state.answers[qKey] = q.options[idx];
    await ctx.answerCbQuery('Обрано');
    try { await ctx.editMessageReplyMarkup(); } catch {}
    state.step += 1;
    await askNext(ctx, state);
    return;
  }

  // ---- MULTI (toggle) і "Далі" ----
  if (data.startsWith('multi_next:') || data.startsWith('multi:')) {
    const parts = data.split(':');
    const isNext = parts[0] === 'multi_next';
    const qKey = parts[1];
    const q = QUESTIONS[state.step];

    if (!q || q.id !== qKey || !Array.isArray(q.options)) {
      await ctx.answerCbQuery();
      return;
    }

    if (isNext) {
      const selected = Array.from(state._multiSelected || [])
        .sort((a, b) => a - b)
        .map(i => q.options[i]);
      state.answers[qKey] = selected;

      state.q7NeedsHours = (qKey === 'q7' && selected.includes('Подача за графіком'));

      await ctx.answerCbQuery('Далі');
      try { await ctx.editMessageReplyMarkup(); } catch {}
      state.step += 1;
      await askNext(ctx, state);
      return;
    } else {
      const idxStr = parts[2];
      const idx = Number.parseInt(idxStr, 10);
      if (Number.isNaN(idx) || idx < 0 || idx >= q.options.length) {
        await ctx.answerCbQuery(); 
        return;
      }
      if (!state._multiSelected) state._multiSelected = new Set();
      if (state._multiSelected.has(idx)) state._multiSelected.delete(idx);
      else state._multiSelected.add(idx);

      await ctx.answerCbQuery('Змінено');
      await ctx.editMessageReplyMarkup(
        multiKeyboard(q.options, q.id, state._multiSelected).reply_markup
      );
      return;
    }
  }

  await ctx.answerCbQuery();
});

bot.on('text', async ctx => {
  const s = getOrCreate(ctx.chat.id);
  const q = QUESTIONS[s.step];
  const text = ctx.message.text.trim();
  if (!q) return;
  if (s.q7NeedsHours) {
    s.answers['q7_hours'] = text;
    s.q7NeedsHours = false;
    await askNext(ctx, s);
    return;
  }
  if (q.type === 'text') {
    s.answers[q.id] = text;
    s.step++;
    await askNext(ctx, s);
  } else if (q.type === 'number_pos') {
    const n = Number(text);
    if (!Number.isInteger(n) || n <= 0) return ctx.reply('Введіть ціле число більше 0.');
    s.answers[q.id] = n; s.step++; await askNext(ctx, s);
  } else if (q.type === 'number_range_0_24') {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 0 || n > 24) return ctx.reply('Введіть ціле число в діапазоні 0–24.');
    s.answers[q.id] = n; s.step++; await askNext(ctx, s);
  } else ctx.reply('Будь ласка, використовуйте кнопки нижче.');
});

bot.launch().then(() => console.log('✅ Bot started (long polling)'));
import express from "express";
const app = express();
const PORT = process.env.PORT || 3000;

app.get("/", (req, res) => res.send("✅ Bot is running (Render ping OK)"));

app.listen(PORT, () => {
  console.log(`🌍 Server running on port ${PORT}`);
});