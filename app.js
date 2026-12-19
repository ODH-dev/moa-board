// 모든 페이지가 같이 쓰는 함수 모음

// 카드 색: CSS 클래스 이름 → 화면에 보이는 이름
const CARD_COLORS = {
  butter: "노랑", peach: "살구", mint: "민트",
  sky: "하늘", lilac: "라벤더", paper: "흰색",
};

// 태그를 만든다. 글자는 textContent로 넣어서 HTML로 해석되지 않게 한다.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function toast(message) {
  let box = document.querySelector(".toast");
  if (!box) box = document.body.appendChild(el("div", "toast"));
  box.textContent = message;
  box.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove("show"), 2600);
}

// ---------- Supabase 연결 ----------

// 대시보드의 Project URL과 공개용 키(anon / publishable). service_role(secret) 키는 절대 넣지 않는다.
const SUPABASE_URL = "https://kijlvkpvchlnvhjwxfzb.supabase.co";
const SUPABASE_KEY = "sb_publishable_DQJM9axVcorsINRGR29XOg_LO2o9hXr";

// 설정 전이거나 라이브러리를 못 불러오면 db는 null이고, 화면 맨 위에 안내를 띄운다
const db = SUPABASE_URL && SUPABASE_KEY && window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
  : null;
if (!db) {
  const bar = el("div", "setup-notice");
  bar.append(el("strong", null, "서버에 연결되지 않았습니다"),
    SUPABASE_URL ? " — 인터넷 연결을 확인해 주세요" : " — app.js에 Supabase URL과 키를 넣어 주세요");
  document.body.prepend(bar);
}

const ERRORS = {
  invalid_credentials: "이메일 또는 비밀번호가 맞지 않습니다.",
  user_already_exists: "이미 가입된 이메일입니다. 로그인 탭에서 들어오세요.",
  email_not_confirmed: "확인 메일의 링크를 누른 뒤 로그인해 주세요.",
};

// Supabase 응답에서 data를 꺼내고, 실패면 화면에 보여 줄 메시지로 Error를 던진다
function unwrap({ data, error }) {
  if (error) throw new Error(ERRORS[error.code] || error.message);
  return data;
}

function client() {
  if (!db) throw new Error("서버에 연결되지 않았습니다");
  return db;
}

// ---------- 계정 ----------

// 이메일 확인이 켜져 있으면 가입해도 로그인되지 않아 false를 돌려준다
async function signUp(email, password) {
  if (password.length < 6) throw new Error("비밀번호를 6자 이상으로 정해 주세요.");
  const data = unwrap(await client().auth.signUp({
    email, password, options: { emailRedirectTo: new URL("dashboard.html", location.href).href },
  }));
  return Boolean(data.session);
}

async function signIn(email, password) {
  unwrap(await client().auth.signInWithPassword({ email, password }));
}

async function signOut() {
  unwrap(await client().auth.signOut());
}

async function currentUser() {
  if (!db) return null;
  return unwrap(await db.auth.getSession()).session?.user || null;
}

// ---------- 보드 ----------

// 내 보드, 최신순. 보드마다 card_count(카드 수)를 붙인다
async function listMyBoards(userId) {
  const boards = unwrap(await client().from("boards").select("*, cards(count)")
    .eq("owner", userId).order("created_at", { ascending: false }));
  return boards.map(b => ({ ...b, card_count: b.cards[0]?.count || 0 }));
}

async function createBoard({ title, description }) {
  return unwrap(await client().from("boards").insert({ title, description }).select().single());
}

// 없으면 null
async function getBoard(id) {
  return unwrap(await client().rpc("get_board", { p_id: id }))[0] || null;
}

// ---------- 카드 ----------

// ponytail: 최근 300장만 돌려준다(schema.sql의 list_cards). 더 필요하면 "더 보기"를 붙인다
async function listCards(boardId) {
  const cards = unwrap(await client().rpc("list_cards", { p_board: boardId }));
  return cards.map(c => ({
    ...c,
    image: c.image_path ? db.storage.from("photos").getPublicUrl(c.image_path).data.publicUrl : null,
  }));
}

// image는 JPEG Blob 또는 null
// shortcut: 카드 저장이 실패하면 올린 사진이 남는다. 쌓이면 주기적으로 지우는 작업을 붙인다
async function addCard({ board_id, author_name, content, color, image }) {
  let image_path = null;
  if (image) {
    image_path = board_id + "/" + crypto.randomUUID() + ".jpg";
    unwrap(await client().storage.from("photos").upload(image_path, image, { contentType: "image/jpeg" }));
  }
  unwrap(await client().from("cards").insert({ board_id, author_name, content, color, image_path }));
}

// 보드 주인만 지울 수 있다 (DB 권한이 막는다)
async function deleteCard(card) {
  const deleted = unwrap(await client().from("cards").delete().eq("id", card.id).select("id"));
  if (!deleted.length) throw new Error("보드 주인만 지울 수 있습니다");
  if (card.image_path) unwrap(await db.storage.from("photos").remove([card.image_path]));
}

// 보드의 카드가 바뀔 때, 그리고 (다시) 연결될 때 onChange를 부른다
function watchCards(boardId, onChange, onStatus) {
  client().channel("board:" + boardId)
    .on("broadcast", { event: "changed" }, onChange)
    .subscribe(status => {
      onStatus(status === "SUBSCRIBED");
      if (status === "SUBSCRIBED") onChange();
    });
}

function boardLink(id) {
  return new URL("board.html?id=" + id, location.href).href;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("링크를 복사했습니다");
  } catch {
    prompt("아래 링크를 복사하세요", text);
  }
}

function timeAgo(iso) {
  const sec = Math.round((new Date(iso) - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("ko", { numeric: "auto" });
  for (const [unit, size] of [["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (Math.abs(sec) >= size) return rtf.format(Math.round(sec / size), unit);
  }
  return "방금";
}
