import { Database } from 'bun:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
export type ReminderKind = 'activity' | 'veg' | 'deadline' | 'news' | 'birthday';
export function createCommunityState(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, 'community.sqlite'), db = new Database(path, { create: true }); chmodSync(path, 0o600);
  db.exec('PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS codes(qq TEXT NOT NULL,profile INTEGER NOT NULL,uid TEXT NOT NULL,code TEXT NOT NULL,PRIMARY KEY(qq,profile,uid)); CREATE TABLE IF NOT EXISTS reminders(bot INTEGER NOT NULL,group_id INTEGER NOT NULL,kind TEXT NOT NULL,PRIMARY KEY(bot,group_id,kind)); CREATE TABLE IF NOT EXISTS news_watermark(bot INTEGER NOT NULL,group_id INTEGER NOT NULL,published_at INTEGER NOT NULL,ids TEXT NOT NULL,PRIMARY KEY(bot,group_id)); CREATE TABLE IF NOT EXISTS news_since(bot INTEGER NOT NULL,group_id INTEGER NOT NULL,since INTEGER NOT NULL,PRIMARY KEY(bot,group_id)); CREATE TABLE IF NOT EXISTS sent(bot INTEGER NOT NULL,group_id INTEGER NOT NULL,kind TEXT NOT NULL,identity TEXT NOT NULL,PRIMARY KEY(bot,group_id,kind,identity));');
  return {
    code(qq: string, profile: number, uid: string) { return (db.query('SELECT code FROM codes WHERE qq=? AND profile=? AND uid=?').get(qq, profile, uid) as {code:string}|null)?.code; },
    setCode(qq:string,profile:number,uid:string,code:string) { db.query('INSERT OR REPLACE INTO codes VALUES(?,?,?,?)').run(qq,profile,uid,code); },
    reminders() { return db.query('SELECT bot,group_id,kind FROM reminders').all() as {bot:number;group_id:number;kind:ReminderKind}[]; },
    setReminder(bot:number,group:number,kind:ReminderKind,on:boolean) { if(on) db.query('INSERT OR IGNORE INTO reminders VALUES(?,?,?)').run(bot,group,kind); else {db.query('DELETE FROM reminders WHERE bot=? AND group_id=? AND kind=?').run(bot,group,kind);if(kind==='news'){db.query('DELETE FROM news_since WHERE bot=? AND group_id=?').run(bot,group);db.query('DELETE FROM news_watermark WHERE bot=? AND group_id=?').run(bot,group);}} },
    newsSeen(bot:number,group:number,publishedAt:number,id:string) { const last=db.query('SELECT published_at,ids FROM news_watermark WHERE bot=? AND group_id=?').get(bot,group) as {published_at:number;ids:string}|null;return Boolean(last&&(publishedAt<last.published_at||(publishedAt===last.published_at&&(JSON.parse(last.ids) as string[]).includes(id)))); },
    markNews(bot:number,group:number,publishedAt:number,id:string) { const last=db.query('SELECT published_at,ids FROM news_watermark WHERE bot=? AND group_id=?').get(bot,group) as {published_at:number;ids:string}|null;if(last&&publishedAt<last.published_at)return;const ids=last&&publishedAt===last.published_at?JSON.parse(last.ids) as string[]:[];if(!ids.includes(id))ids.push(id);db.query('INSERT OR REPLACE INTO news_watermark VALUES(?,?,?,?)').run(bot,group,publishedAt,JSON.stringify(ids)); },
    newsSince(bot:number,group:number) { return (db.query('SELECT since FROM news_since WHERE bot=? AND group_id=?').get(bot,group) as {since:number}|null)?.since; },
    setNewsSince(bot:number,group:number,since:number) { db.query('INSERT OR IGNORE INTO news_since VALUES(?,?,?)').run(bot,group,since); },
    sent(bot:number,group:number,kind:ReminderKind,identity:string) { return Boolean(db.query('SELECT 1 FROM sent WHERE bot=? AND group_id=? AND kind=? AND identity=?').get(bot,group,kind,identity)); },
    mark(bot:number,group:number,kind:ReminderKind,identity:string) { db.query('INSERT OR IGNORE INTO sent VALUES(?,?,?,?)').run(bot,group,kind,identity); },
    prune() { db.query("DELETE FROM sent WHERE rowid < (SELECT COALESCE(MAX(rowid),0)-10000 FROM sent)").run(); },
    close() { db.close(); },
  };
}
