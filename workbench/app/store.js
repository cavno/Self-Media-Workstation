// 存取层：把工作台的读写接到网页自带的数据库上。
// 数据库是后写覆盖，所以每次修改都先取短租约，再核对版本号。
(function (root) {
  'use strict';
  const C = root.Core || require('./core.js');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const NAMES = ['comments', 'kb', 'settings', 'members', 'audit', 'aitests', 'corpus', 'videos', 'vsubs'];
  // 路径：projects/<项目> 是项目配置；members/<项目>/list 是成员；work/<项目>/… 是日常数据。
  // 前两处由数据库规则限制为网页所有者可写。演示项目的成员放在 work 下，任何人都能试着改。
  const where = (pid, name) => name === 'projects' ? 'projects' : name === 'members' && pid !== 'demo' ? `members/${pid}/list` : `work/${pid}/${name}`;

  class Conflict extends Error { constructor() { super('这条内容刚被别人改过，已换成最新版本，请核对后再操作'); this.code = 'conflict'; } }

  function open(db, holder) {
    const col = (env, name) => db.collection(where(env, name));
    const chain = new Map(); // 同一文档一次只写一个
    const queue = (k, f) => { const p = (chain.get(k) || Promise.resolve()).catch(() => {}).then(f); chain.set(k, p); return p; };
    async function retry(f) { try { return await f(); } catch (e) { if (e && e.code === 'unavailable') { await sleep(400 + Math.random() * 600); return f(); } throw e; } }

    // fn 收到当前内容（没有则为 null），返回要保存的内容；返回 undefined 表示不写。
    // expect：调用方看到的版本号，不一致就拒绝，防止覆盖别人的修改。
    function mutate(env, name, id, expect, fn) {
      const path = `${where(env, name)}/${id}`;
      return queue(path, async () => {
        const ref = col(env, name).doc(id);
        let got = null;
        for (let i = 0; i < 12; i++) {
          got = await retry(() => ref.acquire({ holder, ttlMs: 1500 }));
          if (got.acquired) break;
          await sleep(250 + Math.random() * 250);
        }
        if (!got.acquired) throw new Error('有人正在修改这条内容，请稍后再试');
        const snap = await retry(() => ref.get());
        const cur = snap.exists && snap.data() && snap.data().v != null ? C.clone(snap.data()) : null;
        if (expect != null && (cur ? cur.v : 0) !== expect) throw new Conflict();
        const next = await fn(cur);
        if (next === undefined) return cur;
        next.v = (cur ? cur.v : 0) + 1;
        await retry(() => ref.set(C.clone(next)));
        return next;
      });
    }
    // 新建编号随机的文档，不会和别人撞上，不用先占租约
    const create = (env, name, id, doc) => queue(`${where(env, name)}/${id}`, async () => { const next = Object.assign(C.clone(doc), { v: 1 }); await retry(() => col(env, name).doc(id).set(C.clone(next))); return next; });
    // 审计按天合并，每份最多 400 条
    function audit(env, now, by, what, denied) {
      const day = C.fmt(now, true);
      return mutate(env, 'audit', day, null, cur => {
        cur = cur || { id: day, list: [] };
        cur.list.push({ at: now, by, what: C.mask(what).text, denied: !!denied });
        if (cur.list.length > 400) cur.list.splice(0, cur.list.length - 400);
        return cur;
      });
    }
    function watch(env, cb, err) {
      const offs = NAMES.map(name => col(env, name).onSnapshot(
        s => cb(name, s.docs.map(d => d.data()).filter(x => x && x.v != null), s.metadata.fromCache), err));
      return () => offs.forEach(f => f());
    }
    const remove = (env, name, id) => queue(`${where(env, name)}/${id}`, () => retry(() => col(env, name).doc(id).delete()));
    const watchProjects = (cb, err) => col('', 'projects').onSnapshot(s => cb(s.docs.map(d => d.data()).filter(x => x && x.v != null), s.metadata.fromCache), err);
    async function clear(env, names) {
      for (const n of names) { const s = await col(env, n).limit(1000).get(); for (const d of s.docs) await retry(() => col(env, n).doc(d.id).delete()); }
    }
    return { mutate, create, audit, watch, watchProjects, remove, clear };
  }
  const api = { open, Conflict, NAMES };
  root.Store = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
