// 아침 알림 발송기. GitHub Actions에서 돌아간다.
// 1) Gist 백업(celpip-arena.json)에서 오늘 기록이 있는지 본다 → 있으면 안 보낸다
// 2) 구독 정보(celpip-push.json)로 Web Push를 보낸다
// 필요한 것: secrets.GIST_ID, secrets.VAPID_PRIVATE_KEY, (env) VAPID_PUBLIC_KEY
import { createRequire } from 'node:module';
const webpush = createRequire(import.meta.url)('web-push');

const TZ = 'America/Vancouver';
const { GIST_ID, VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY, FORCE, DRY_RUN, GIST_JSON } = process.env;
const PUSH_HOUR = parseInt(process.env.PUSH_HOUR || '6', 10);

function local(d = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false, weekday: 'short' }).formatToParts(d).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: parseInt(parts.hour, 10) % 24, wd: parts.weekday };
}
function shift(k, n) { const [y, m, d] = k.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d)); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }

async function loadGist() {
  if (GIST_JSON) return JSON.parse(GIST_JSON);               // 테스트용
  if (!GIST_ID) throw new Error('GIST_ID secret이 없어');
  const r = await fetch(`https://api.github.com/gists/${GIST_ID}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'celpip-arena-push' } });
  if (!r.ok) throw new Error(`gist 읽기 실패 HTTP ${r.status}`);
  const g = await r.json();
  const read = async (name) => { const f = g.files && g.files[name]; if (!f) return null; if (f.truncated) { const rr = await fetch(f.raw_url); return rr.text(); } return f.content; };
  const arena = await read('celpip-arena.json'), push = await read('celpip-push.json');
  return { arena: arena ? JSON.parse(arena) : null, push: push ? JSON.parse(push) : null };
}

export function compose(runs, now) {
  const today = now.date;
  const has = (d) => runs.some(r => r.date === d);
  if (has(today)) return null;
  let streak = 0, c = shift(today, -1); while (has(c)) { streak++; c = shift(c, -1); }
  let gap = 0; if (runs.length) { const last = runs.map(r => r.date).sort().pop(); c = today; while (c !== last && gap < 60) { c = shift(c, -1); gap++; } }
  const cat = { Mon: '쓰기', Tue: '말하기', Wed: '쓰기', Thu: '읽기', Fri: '말하기', Sat: '듣기' }[now.wd];
  const day = cat ? `오늘은 ${cat} 날. ` : '';
  if (!runs.length) return { title: '셀핍 아레나', body: '첫 판 아직. 스피드 라운드는 5분이면 돼.' };
  if (gap >= 3) return { title: `${gap}일 쉬었어`, body: '복귀일은 15분짜리 하나만. 밀린 건 버려.' };
  if (streak >= 1) return { title: `연속 ${streak}일`, body: `${day}오늘 아직 0판. 끊기 전에 한 판.` };
  return { title: '셀핍 아레나', body: `${day}오늘 아직 0판. 5분짜리 하나.` };
}

async function main() {
  const now = local();
  console.log(`밴쿠버 ${now.date} ${now.hour}시 (${now.wd}) / 목표 ${PUSH_HOUR}시 / force=${!!FORCE}`);
  if (!FORCE && now.hour !== PUSH_HOUR) { console.log('지금 시각이 아니라서 건너뜀'); return; }
  const g = await loadGist();
  if (!g.push) { console.log('구독 정보가 없어. 앱 설정에서 "알림 켜기"를 눌러야 해.'); return; }
  const runs = (g.arena && g.arena.runs) || [];
  let msg = compose(runs, now);
  if (!msg) { if (FORCE) msg = { title: '셀핍 아레나', body: '테스트 알림. 오늘은 이미 했네.' }; else { console.log('오늘 기록 있음 → 안 보냄'); return; } }
  console.log('보낼 내용:', JSON.stringify(msg));
  if (DRY_RUN) return;
  if (!VAPID_PRIVATE_KEY || !VAPID_PUBLIC_KEY) throw new Error('VAPID 키가 없어 (secrets.VAPID_PRIVATE_KEY)');
  webpush.setVapidDetails('https://github.com/LILYSUMMER/celpip', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  try {
    await webpush.sendNotification(g.push, JSON.stringify({ ...msg, url: './' }), { TTL: 6 * 3600, urgency: 'high' });
    console.log('발송 완료');
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) { console.error('구독이 만료됐어. 앱 설정에서 알림을 껐다 다시 켜줘.'); process.exit(1); }
    throw e;
  }
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message || e); process.exit(1); });
