import { describe, expect, it } from 'vitest';
import { openDatabase, openMemoryDatabase } from '../src/core/db.ts';
import { civilToday, isCivilDate } from '../src/core/time.ts';
import { AgentItemService, TaskService, type AgentItemError } from '../src/modules/tasks/index.ts';
import { tempDir } from './helpers.ts';

describe('civil dates', () => {
  it('evaluates today in Europe/Zurich, not UTC', () => {
    // 23:30 UTC on 2026-11-24 is already 00:30 on 2026-11-25 in Zurich (UTC+1).
    const late = new Date('2026-11-24T23:30:00Z');
    expect(civilToday('Europe/Zurich', late)).toBe('2026-11-25');
    expect(civilToday('UTC', late)).toBe('2026-11-24');
    // Summer time: UTC+2.
    expect(civilToday('Europe/Zurich', new Date('2026-07-01T22:30:00Z'))).toBe('2026-07-02');
  });

  it('accepts only real YYYY-MM-DD dates', () => {
    expect(isCivilDate('2026-02-28')).toBe(true);
    expect(isCivilDate('2026-02-30')).toBe(false);
    expect(isCivilDate('2026-2-3')).toBe(false);
    expect(isCivilDate('28.02.2026')).toBe(false);
  });
});

describe('TaskService', () => {
  it('creates, edits, completes, filters and deletes tasks', () => {
    const tasks = new TaskService(openMemoryDatabase(), 'Europe/Zurich');
    const a = tasks.create({ title: 'Steuern', note: 'Belege sammeln', dueDate: '2026-12-01', category: 'Haushalt' });
    const b = tasks.create({ title: 'Velo flicken', category: 'Freizeit' });
    tasks.create({ title: 'Ohne Liste' });

    expect(tasks.update(a.id, { title: 'Steuererklärung', dueDate: null }).dueDate).toBeNull();
    const done = tasks.update(b.id, { done: true });
    expect(done.done).toBe(true);
    expect(done.completedAt).not.toBeNull();
    expect(tasks.update(b.id, { done: false }).completedAt).toBeNull();
    tasks.update(b.id, { done: true });

    expect(tasks.list({ status: 'open' }).items.map((t) => t.title)).toEqual(['Ohne Liste', 'Steuererklärung']);
    expect(tasks.list({ status: 'done' }).items.map((t) => t.title)).toEqual(['Velo flicken']);
    expect(tasks.list({ category: 'Haushalt' }).items.map((t) => t.title)).toEqual(['Steuererklärung']);
    expect(tasks.list({ query: 'belege' }).total).toBe(1);
    expect(tasks.categories()).toEqual(['Freizeit', 'Haushalt']);

    tasks.remove(a.id);
    expect(tasks.get(a.id)).toBeUndefined();
    expect(() => tasks.remove(a.id)).toThrow(/nicht gefunden/);
  });

  it('rejects invalid due dates and empty titles', () => {
    const tasks = new TaskService(openMemoryDatabase(), 'Europe/Zurich');
    expect(() => tasks.create({ title: 'x', dueDate: '2026-13-01' })).toThrow(/JJJJ-MM-TT/);
    expect(() => tasks.create({ title: '' })).toThrow(/Titel/);
  });

  it('splits overdue, due today and upcoming in the configured time zone', () => {
    const tasks = new TaskService(openMemoryDatabase(), 'Europe/Zurich');
    tasks.create({ title: 'Gestern', dueDate: '2026-11-24' });
    tasks.create({ title: 'Heute', dueDate: '2026-11-25' });
    tasks.create({ title: 'Morgen', dueDate: '2026-11-26' });
    tasks.create({ title: 'Irgendwann' });
    tasks.create({ title: 'Erledigt', dueDate: '2026-11-20', done: true });

    // 23:30 UTC on the 24th is the 25th in Zurich.
    const summary = tasks.summary(new Date('2026-11-24T23:30:00Z'));
    expect(summary.today).toBe('2026-11-25');
    expect(summary.overdue.map((t) => t.title)).toEqual(['Gestern']);
    expect(summary.dueToday.map((t) => t.title)).toEqual(['Heute']);
    expect(summary.upcoming.map((t) => t.title)).toEqual(['Morgen', 'Irgendwann']);
    expect(summary.openCount).toBe(4);
  });

  it('persists tasks across a restart (file database)', () => {
    const dir = tempDir();
    const first = openDatabase(dir);
    new TaskService(first, 'Europe/Zurich').create({ title: 'Bleibt erhalten', dueDate: '2026-12-24' });
    first.close();

    const second = openDatabase(dir);
    const tasks = new TaskService(second, 'Europe/Zurich');
    expect(tasks.list().items.map((t) => [t.title, t.dueDate])).toEqual([['Bleibt erhalten', '2026-12-24']]);
    expect(second.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
    expect(second.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    second.close();
  });
});

describe('AgentItemService', () => {
  const setup = () => {
    const db = openMemoryDatabase();
    const tasks = new TaskService(db, 'Europe/Zurich');
    return { db, tasks, items: new AgentItemService(db, 'Europe/Zurich', tasks) };
  };
  const refusal = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      return (error as AgentItemError).reason;
    }
    return undefined;
  };

  it('keeps open entries by follow-up date (undated last), closed ones after, and only open ones changeable', () => {
    const { items } = setup();
    const undated = items.add({ title: 'Ohne Datum' });
    const later = items.add({ title: 'Steuern', followUpDate: '2026-12-04' });
    const sooner = items.add({ title: 'Velomech nachfragen', note: 'Offerte für Bremsen', followUpDate: '2026-12-01' });
    const gone = items.add({ title: 'Paket abholen' });
    items.close(gone.id, 'done', 'Paket ist da');

    expect(items.list().items.map((item) => item.title)).toEqual(['Velomech nachfragen', 'Steuern', 'Ohne Datum', 'Paket abholen']);
    expect(items.list({ status: 'open' }).total).toBe(3);
    expect(items.get(gone.id)).toMatchObject({ status: 'done', closeReason: 'Paket ist da' });

    expect(items.update(sooner.id, { followUpDate: null, note: '' })).toMatchObject({ followUpDate: null, note: null, title: 'Velomech nachfragen' });
    expect(refusal(() => items.update(gone.id, { title: 'Neu' }))).toBe('closed');
    expect(refusal(() => items.close(gone.id, 'dropped', 'x'))).toBe('closed');
    expect(refusal(() => items.update(999, { title: 'x' }))).toBe('not_found');
    expect(refusal(() => items.add({ title: 'x', followUpDate: '2026-02-30' }))).toBe('invalid_date');
    expect(items.close(later.id, 'dropped', 'Erledigt der Treuhänder').status).toBe('dropped');

    items.remove(undated.id);
    expect(items.get(undated.id)).toBeUndefined();
  });

  it('converts an open entry into a regular task marked «Von dir übernommen»', () => {
    const { items, tasks } = setup();
    const entry = items.add({ title: 'Velomech nachfragen', followUpDate: '2026-12-01' });
    const { task, item } = items.convert(entry.id, { title: 'Velomech anrufen', dueDate: '2026-12-02' });
    expect(task).toMatchObject({ title: 'Velomech anrufen', createdByAgent: false });
    expect(item).toMatchObject({ status: 'taken_over', taskId: task.id });
    expect(refusal(() => items.convert(entry.id, { title: 'Nochmals' }))).toBe('closed');
    expect(tasks.list().total).toBe(1);
  });

  it('creates tasks for the user only with the «Vom Agenten» marker and at most 10 per calendar day', () => {
    const { items, tasks } = setup();
    // 23:30 UTC is already the next day in Zurich, so the limit starts afresh.
    const evening = new Date('2026-11-30T22:00:00Z');
    const nextDay = new Date('2026-11-30T23:30:00Z');
    for (let i = 0; i < 10; i++) items.createTask({ title: `Aufgabe ${i}` }, evening);
    expect(refusal(() => items.createTask({ title: 'Elfte' }, evening))).toBe('task_daily_limit');
    tasks.create({ title: 'Eigene Aufgabe' }, { now: evening });
    expect(items.createTask({ title: 'Morgen' }, nextDay).createdByAgent).toBe(true);
    expect(tasks.list().items.filter((task) => task.createdByAgent)).toHaveLength(11);
  });

  it('enforces 30 open entries and 20 new entries per calendar day', () => {
    const { items } = setup();
    const day1 = new Date('2026-11-30T10:00:00Z');
    const day2 = new Date('2026-12-01T10:00:00Z');
    const first = Array.from({ length: 20 }, (_, i) => items.add({ title: `Eintrag ${i}` }, undefined, day1));
    expect(refusal(() => items.add({ title: 'Zu viel' }, undefined, day1))).toBe('daily_limit');
    for (let i = 0; i < 10; i++) items.add({ title: `Tag zwei ${i}` }, undefined, day2);
    expect(refusal(() => items.add({ title: 'Voll' }, undefined, day2))).toBe('open_limit');
    items.close(first[0]!.id, 'done', 'erledigt', day2);
    expect(items.add({ title: 'Wieder Platz' }, undefined, day2).status).toBe('open');
  });

  it('deletes closed entries 30 days after closing and remembers the chat an entry came from', () => {
    const { db, items } = setup();
    const at = new Date().toISOString();
    const chatId = Number(
      db.prepare("INSERT INTO chat_threads (title, created_at, updated_at) VALUES ('Velo-Planung', ?, ?)").run(at, at).lastInsertRowid,
    );
    const linked = items.add({ title: 'Aus dem Chat' }, chatId);
    expect(linked).toMatchObject({ chatId, chatTitle: 'Velo-Planung' });
    expect(items.add({ title: 'Ohne Chat' }, 999).chatId).toBeNull();
    db.prepare('DELETE FROM chat_threads WHERE id = ?').run(chatId);
    expect(items.get(linked.id)).toMatchObject({ chatId: null, chatTitle: null });

    const closedAt = new Date('2026-11-01T10:00:00Z');
    const old = items.add({ title: 'Alt' }, undefined, closedAt);
    items.close(old.id, 'done', 'vorbei', closedAt);
    expect(items.list({}, new Date('2026-11-30T10:00:00Z')).items.some((item) => item.id === old.id)).toBe(true);
    expect(items.list({}, new Date('2026-12-01T10:00:01Z')).items.some((item) => item.id === old.id)).toBe(false);
  });
});
