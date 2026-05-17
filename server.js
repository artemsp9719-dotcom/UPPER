const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const MAX_JSON_BODY_BYTES = 256 * 1024;

const ADMIN_PASSWORD = configuredAdminPassword();
const ADMIN_PASSWORD_VERSION = `admin-password-${crypto.createHash("sha256").update(ADMIN_PASSWORD).digest("hex").slice(0, 12)}`;
const SKIN_ASSET_VERSION = "skins-models-v1";
const SKIN_CATALOG_VERSION = "models-100k-v1";
const STEAM_OPENID_ENDPOINT = "https://steamcommunity.com/openid/login";
const OPENID_NS = "http://specs.openid.net/auth/2.0";
const OPENID_IDENTIFIER_SELECT = "http://specs.openid.net/auth/2.0/identifier_select";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".m4a": "audio/mp4",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

const rateBuckets = new Map();

function configuredAdminPassword() {
  const fromEnv = String(process.env.UPPER_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || "").trim();
  if (fromEnv) return fromEnv;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const passwordFile = path.join(DATA_DIR, "admin-password.txt");
  if (fs.existsSync(passwordFile)) {
    const existing = fs.readFileSync(passwordFile, "utf8").trim();
    if (existing) return existing;
  }

  const generated = crypto.randomBytes(18).toString("base64url");
  fs.writeFileSync(passwordFile, `${generated}\n`, { mode: 0o600 });
  console.log(`Generated local admin password in ${passwordFile}. Do not commit this file.`);
  return generated;
}

function setSecurityHeaders(res) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Content-Security-Policy": [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      "media-src 'self'",
      "connect-src 'self'",
      "form-action 'self' https://steamcommunity.com"
    ].join("; ")
  };

  if (IS_PRODUCTION) {
    headers["Strict-Transport-Security"] = "max-age=15552000; includeSubDomains";
  }

  for (const [name, value] of Object.entries(headers)) {
    if (!res.hasHeader(name)) res.setHeader(name, value);
  }
}

function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "local")
    .split(",")[0]
    .trim();
}

function isSafeMethod(method) {
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

function isSameOriginRequest(req) {
  const expected = new URL(requestOrigin(req)).origin;
  const origin = req.headers.origin;
  if (origin) {
    try {
      return new URL(origin).origin === expected;
    } catch {
      return false;
    }
  }

  const referer = req.headers.referer;
  if (referer) {
    try {
      return new URL(referer).origin === expected;
    } catch {
      return false;
    }
  }

  return true;
}

function applyRateLimit(req, res, scope, limit, windowMs) {
  const now = Date.now();
  if (rateBuckets.size > 5000) {
    for (const [key, bucket] of rateBuckets) {
      if (bucket.resetAt <= now) rateBuckets.delete(key);
    }
  }

  const key = `${clientIp(req)}:${scope}`;
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }

  if (bucket.count >= limit) {
    res.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
    sendError(res, 429, "Слишком много запросов. Подожди немного и попробуй снова.");
    return false;
  }

  bucket.count += 1;
  return true;
}

function guardApiRequest(req, res, pathname) {
  if (!isSafeMethod(req.method) && !isSameOriginRequest(req)) {
    sendError(res, 403, "Запрос заблокирован защитой сайта.");
    return false;
  }

  if (pathname === "/api/login") {
    return applyRateLimit(req, res, "login", 12, 15 * 60 * 1000);
  }
  if (pathname === "/api/upgrade") {
    return applyRateLimit(req, res, "upgrade", 90, 60 * 1000);
  }
  if (pathname.startsWith("/api/admin")) {
    return applyRateLimit(req, res, "admin", 120, 60 * 1000);
  }
  if (!isSafeMethod(req.method)) {
    return applyRateLimit(req, res, "write", 180, 60 * 1000);
  }

  return true;
}

let seedSkins = [
  {
    id: "matte-service",
    name: "Service Pistol | Matte",
    rarity: "Common",
    category: "Pistol",
    price: 10,
    image: "/assets/skins/matte-service.png",
    accent: "#8a93a0",
    active: true
  },
  {
    id: "compact-charcoal",
    name: "Compact Pistol | Charcoal",
    rarity: "Common",
    category: "Pistol",
    price: 16,
    image: "/assets/skins/compact-charcoal.png",
    accent: "#6f7f89",
    active: true
  },
  {
    id: "blue-smg",
    name: "SMG | Muted Blue",
    rarity: "Uncommon",
    category: "SMG",
    price: 24,
    image: "/assets/skins/blue-smg.png",
    accent: "#4b78a0",
    active: true
  },
  {
    id: "olive-smg",
    name: "SMG | Olive Issue",
    rarity: "Uncommon",
    category: "SMG",
    price: 35,
    image: "/assets/skins/olive-smg.png",
    accent: "#78805a",
    active: true
  },
  {
    id: "plain-pump",
    name: "Pump Shotgun | Plain",
    rarity: "Rare",
    category: "Shotgun",
    price: 50,
    image: "/assets/skins/plain-pump.png",
    accent: "#8e8b82",
    active: true
  },
  {
    id: "walnut-pump",
    name: "Pump Shotgun | Walnut",
    rarity: "Rare",
    category: "Shotgun",
    price: 72,
    image: "/assets/skins/walnut-pump.png",
    accent: "#9b6b43",
    active: true
  },
  {
    id: "black-carbine",
    name: "Carbine | Black",
    rarity: "Rare",
    category: "Carbine",
    price: 96,
    image: "/assets/skins/black-carbine.png",
    accent: "#5f6b72",
    active: true
  },
  {
    id: "sand-carbine",
    name: "Carbine | Sand",
    rarity: "Epic",
    category: "Carbine",
    price: 140,
    image: "/assets/skins/sand-carbine.png",
    accent: "#b79b6e",
    active: true
  },
  {
    id: "olive-rifle",
    name: "Assault Rifle | Olive",
    rarity: "Epic",
    category: "Rifle",
    price: 210,
    image: "/assets/skins/olive-rifle.png",
    accent: "#7f8758",
    active: true
  },
  {
    id: "copper-rifle",
    name: "Assault Rifle | Copper",
    rarity: "Epic",
    category: "Rifle",
    price: 320,
    image: "/assets/skins/copper-rifle.png",
    accent: "#bd7446",
    active: true
  },
  {
    id: "scout-sniper",
    name: "Scout Sniper | Field",
    rarity: "Legendary",
    category: "Sniper",
    price: 480,
    image: "/assets/skins/scout-sniper.png",
    accent: "#7d855f",
    active: true
  },
  {
    id: "forest-hunter",
    name: "Hunting Rifle | Forest",
    rarity: "Legendary",
    category: "Sniper",
    price: 720,
    image: "/assets/skins/forest-hunter.png",
    accent: "#8b6948",
    active: true
  },
  {
    id: "steel-knife",
    name: "Combat Knife | Steel",
    rarity: "Legendary",
    category: "Knife",
    price: 1050,
    image: "/assets/skins/steel-knife.png",
    accent: "#aab0b0",
    active: true
  },
  {
    id: "black-tanto",
    name: "Tanto Knife | Black",
    rarity: "Mythic",
    category: "Knife",
    price: 1600,
    image: "/assets/skins/black-tanto.png",
    accent: "#6f737a",
    active: true
  },
  {
    id: "ruby-knife",
    name: "Field Knife | Ruby",
    rarity: "Mythic",
    category: "Knife",
    price: 2400,
    image: "/assets/skins/ruby-knife.png",
    accent: "#c84e52",
    active: true
  },
  {
    id: "gold-pistol",
    name: "Service Pistol | Engraved Gold",
    rarity: "Mythic",
    category: "Pistol",
    price: 3600,
    image: "/assets/skins/gold-pistol.png",
    accent: "#caa24d",
    active: true
  },
  {
    id: "carbon-service",
    name: "Service Pistol | Carbon",
    rarity: "Common",
    category: "Pistol",
    price: 12,
    image: "/assets/skins/carbon-service.png",
    accent: "#6d7b85",
    active: true
  },
  {
    id: "navy-compact",
    name: "Compact Pistol | Navy",
    rarity: "Common",
    category: "Pistol",
    price: 18,
    image: "/assets/skins/navy-compact.png",
    accent: "#3f6f91",
    active: true
  },
  {
    id: "ash-smg",
    name: "SMG | Ash",
    rarity: "Uncommon",
    category: "SMG",
    price: 28,
    image: "/assets/skins/ash-smg.png",
    accent: "#737b82",
    active: true
  },
  {
    id: "khaki-smg",
    name: "SMG | Khaki",
    rarity: "Uncommon",
    category: "SMG",
    price: 42,
    image: "/assets/skins/khaki-smg.png",
    accent: "#8a865b",
    active: true
  },
  {
    id: "graphite-pump",
    name: "Pump Shotgun | Graphite",
    rarity: "Rare",
    category: "Shotgun",
    price: 60,
    image: "/assets/skins/graphite-pump.png",
    accent: "#69737b",
    active: true
  },
  {
    id: "field-pump",
    name: "Pump Shotgun | Field Tape",
    rarity: "Rare",
    category: "Shotgun",
    price: 88,
    image: "/assets/skins/field-pump.png",
    accent: "#7e7651",
    active: true
  },
  {
    id: "slate-carbine",
    name: "Carbine | Slate",
    rarity: "Rare",
    category: "Carbine",
    price: 120,
    image: "/assets/skins/slate-carbine.png",
    accent: "#536979",
    active: true
  },
  {
    id: "tan-carbine",
    name: "Carbine | Tan Line",
    rarity: "Epic",
    category: "Carbine",
    price: 180,
    image: "/assets/skins/tan-carbine.png",
    accent: "#b28d5f",
    active: true
  },
  {
    id: "ranger-rifle",
    name: "Assault Rifle | Ranger",
    rarity: "Epic",
    category: "Rifle",
    price: 260,
    image: "/assets/skins/ranger-rifle.png",
    accent: "#687b55",
    active: true
  },
  {
    id: "oxide-rifle",
    name: "Assault Rifle | Oxide",
    rarity: "Epic",
    category: "Rifle",
    price: 390,
    image: "/assets/skins/oxide-rifle.png",
    accent: "#a95f48",
    active: true
  },
  {
    id: "patrol-sniper",
    name: "Scout Sniper | Patrol",
    rarity: "Legendary",
    category: "Sniper",
    price: 560,
    image: "/assets/skins/patrol-sniper.png",
    accent: "#5f7f79",
    active: true
  },
  {
    id: "walnut-hunter",
    name: "Hunting Rifle | Walnut Dark",
    rarity: "Legendary",
    category: "Sniper",
    price: 820,
    image: "/assets/skins/walnut-hunter.png",
    accent: "#76543a",
    active: true
  },
  {
    id: "utility-knife",
    name: "Combat Knife | Utility",
    rarity: "Legendary",
    category: "Knife",
    price: 1200,
    image: "/assets/skins/utility-knife.png",
    accent: "#909875",
    active: true
  },
  {
    id: "night-tanto",
    name: "Tanto Knife | Night",
    rarity: "Mythic",
    category: "Knife",
    price: 1800,
    image: "/assets/skins/night-tanto.png",
    accent: "#55616f",
    active: true
  },
  {
    id: "crimson-field",
    name: "Field Knife | Crimson",
    rarity: "Mythic",
    category: "Knife",
    price: 2700,
    image: "/assets/skins/crimson-field.png",
    accent: "#b94348",
    active: true
  },
  {
    id: "ivory-service",
    name: "Service Pistol | Ivory Gold",
    rarity: "Mythic",
    category: "Pistol",
    price: 4200,
    image: "/assets/skins/ivory-service.png",
    accent: "#d0b46c",
    active: true
  },
  {
    id: "blackline-rifle",
    name: "Assault Rifle | Blackline",
    rarity: "Exotic",
    category: "Rifle",
    price: 6200,
    image: "/assets/skins/blackline-rifle.png",
    accent: "#2f93aa",
    active: true
  },
  {
    id: "obsidian-knife",
    name: "Tanto Knife | Obsidian",
    rarity: "Exotic",
    category: "Knife",
    price: 9000,
    image: "/assets/skins/obsidian-knife.png",
    accent: "#8f70d6",
    active: true
  }
];

const uniqueSkinRows = `
matte-service;Service Pistol | Matte;Common;Pistol;10;#8a93a0
compact-charcoal;Compact Pistol | Charcoal;Common;Pistol;15;#6f7f89
carbon-service;Service Pistol | Carbon;Common;Pistol;22;#6d7b85
navy-compact;Compact Pistol | Navy;Common;Pistol;32;#3f6f91
blue-smg;SMG | Muted Blue;Common;SMG;45;#4b78a0
gold-pistol;Service Pistol | Brass;Uncommon;Pistol;65;#caa24d
ivory-service;Service Pistol | Ivory;Uncommon;Pistol;90;#d0b46c
olive-smg;SMG | Olive Issue;Uncommon;SMG;125;#78805a
ash-smg;SMG | Ash;Uncommon;SMG;170;#737b82
khaki-smg;SMG | Khaki;Rare;SMG;230;#8a865b
tactical-pdw;SMG | Cobalt Rail;Rare;SMG;310;#4f8294
drum-smg;SMG | Workshop Copper;Rare;SMG;430;#9a6b45
plain-pump;Pump Shotgun | Plain;Rare;Shotgun;600;#8e8b82
walnut-pump;Pump Shotgun | Walnut;Rare;Shotgun;820;#9b6b43
graphite-pump;Pump Shotgun | Graphite;Epic;Shotgun;1150;#69737b
field-pump;Pump Shotgun | Field Tape;Epic;Shotgun;1600;#7e7651
semi-shotgun;Pump Shotgun | Patrol;Epic;Shotgun;2200;#5f7f79
breacher-12;Pump Shotgun | Desert Wrap;Epic;Shotgun;3000;#b28d5f
black-carbine;Carbine | Black;Epic;Carbine;4100;#5f6b72
sand-carbine;Carbine | Sand;Legendary;Carbine;5600;#b79b6e
slate-carbine;Carbine | Slate;Legendary;Carbine;7600;#536979
tan-carbine;Carbine | Tan Line;Legendary;Carbine;10000;#b28d5f
carbine-phantom;Carbine | Phantom;Legendary;Carbine;12000;#596e7a
olive-rifle;Assault Rifle | Olive;Legendary;Rifle;15000;#7f8758
copper-rifle;Assault Rifle | Copper;Legendary;Rifle;19000;#bd7446
ranger-rifle;Assault Rifle | Ranger;Mythic;Rifle;24000;#687b55
oxide-rifle;Assault Rifle | Oxide;Mythic;Rifle;30000;#a95f48
blackline-rifle;Assault Rifle | Blackline;Mythic;Rifle;37000;#2f93aa
rifle-sentinel;Assault Rifle | Sentinel;Mythic;Rifle;45000;#5d7da5
rifle-heritage;Assault Rifle | Heritage;Mythic;Rifle;55000;#9d744e
marksman-rail;Scout Sniper | Rail;Mythic;Sniper;61000;#7c8fa3
dmr-steel;Scout Sniper | Brushed Steel;Exotic;Sniper;67000;#aab0b0
lever-rifle;Hunting Rifle | Frontier;Exotic;Sniper;72000;#9c6a3f
scout-sniper;Scout Sniper | Field;Exotic;Sniper;76000;#7d855f
patrol-sniper;Scout Sniper | Patrol;Exotic;Sniper;79000;#5f7f79
forest-hunter;Hunting Rifle | Forest;Exotic;Sniper;82000;#8b6948
walnut-hunter;Hunting Rifle | Walnut Dark;Exotic;Sniper;85000;#76543a
longbow-sniper;Scout Sniper | Pine;Exotic;Sniper;88000;#6e7f5a
compact-sniper;Scout Sniper | Slate;Exotic;Sniper;90000;#667a84
sniper-obsidian;Scout Sniper | Obsidian;Exotic;Sniper;92000;#6c67a8
steel-knife;Combat Knife | Steel;Legendary;Knife;1050;#aab0b0
utility-knife;Combat Knife | Utility;Epic;Knife;2400;#909875
black-tanto;Tanto Knife | Black;Legendary;Knife;6200;#6f737a
night-tanto;Tanto Knife | Night;Mythic;Knife;13200;#55616f
ruby-knife;Field Knife | Ruby;Legendary;Knife;9800;#c84e52
crimson-field;Field Knife | Crimson;Mythic;Knife;33500;#b94348
bayonet-frost;Combat Knife | Frost;Mythic;Knife;41000;#91b4c8
karambit-carbon;Tanto Knife | Carbon;Mythic;Knife;50000;#6f7680
cleaver-utility;Combat Knife | Stonewash;Exotic;Knife;93000;#9c9872
hatchet-field;Combat Knife | Field;Exotic;Knife;94000;#7f7a55
sidearm-onyx;Compact Pistol | Onyx;Exotic;Pistol;95000;#60606b
burst-pistol;Compact Pistol | Alpine;Exotic;Pistol;96000;#8ba7b7
heavy-revolver;Service Pistol | Case Hardened;Exotic;Pistol;97000;#a77a50
bullpup-ash;Carbine | Ash;Exotic;Carbine;97500;#77838b
vector-slate;SMG | Slate;Exotic;SMG;98000;#66717c
pistol-aurum;Service Pistol | Aurum;Exotic;Pistol;98500;#d2a84e
knife-ivory;Combat Knife | Ivory;Exotic;Knife;99000;#d8d2b0
sniper-royal;Scout Sniper | Royal;Exotic;Sniper;99500;#8f70d6
knife-monarch;Tanto Knife | Monarch;Exotic;Knife;100000;#d6b75a
obsidian-knife;Tanto Knife | Obsidian;Exotic;Knife;100000;#8f70d6
`;

seedSkins = uniqueSkinRows
  .trim()
  .split("\n")
  .map((row) => {
    const [id, name, rarity, category, price, accent] = row.split(";");
    return {
      id,
      name,
      rarity,
      category,
      price: Number(price),
      image: `/assets/skins/${id}.png`,
      accent,
      active: true
    };
  });

function ensureDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) return;

  const now = new Date().toISOString();
  const db = {
    meta: {
      createdAt: now,
      startBalance: 100,
      houseEdge: 5,
      adminPasswordVersion: ADMIN_PASSWORD_VERSION
    },
    users: [
      {
        id: "user_admin",
        username: "admin",
        passwordHash: hashPassword(ADMIN_PASSWORD),
        role: "admin",
        balance: 100,
        createdAt: now
      },
      {
        id: "user_player",
        username: "player",
        passwordHash: "",
        role: "player",
        balance: 100,
        createdAt: now
      }
    ],
    skins: seedSkins,
    inventory: [],
    sessions: {},
    history: [],
    upgradeTweaks: [],
    promoCodes: []
  };

  saveDb(db);
}

function loadDb() {
  ensureDb();
  const db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  let changed = false;
  if (!db.meta) {
    db.meta = {};
    changed = true;
  }
  if (!Array.isArray(db.promoCodes)) db.promoCodes = [];
  const promoCount = db.promoCodes.length;
  db.promoCodes = db.promoCodes.filter((promo) => promo.id !== "promo_welcome25");
  if (db.promoCodes.length !== promoCount) changed = true;
  if (!Array.isArray(db.upgradeTweaks)) {
    db.upgradeTweaks = [];
    changed = true;
  }
  if (!Array.isArray(db.skins)) {
    db.skins = [];
    changed = true;
  }
  if (db.meta.skinCatalogVersion !== SKIN_CATALOG_VERSION) {
    db.skins = seedSkins.map((skin) => ({ ...skin }));
    db.meta.skinCatalogVersion = SKIN_CATALOG_VERSION;
    changed = true;
  }
  const existingSkinIds = new Set(db.skins.map((skin) => skin.id));
  for (const seedSkin of seedSkins) {
    if (!existingSkinIds.has(seedSkin.id)) {
      db.skins.push({ ...seedSkin });
      changed = true;
    }
  }
  if (!db.sessions || typeof db.sessions !== "object") {
    db.sessions = {};
    changed = true;
  }
  const admin = Array.isArray(db.users) ? db.users.find((user) => user.username === "admin") : null;
  if (admin && db.meta.adminPasswordVersion !== ADMIN_PASSWORD_VERSION) {
    admin.passwordHash = hashPassword(ADMIN_PASSWORD);
    db.meta.adminPasswordVersion = ADMIN_PASSWORD_VERSION;
    for (const [sessionToken, session] of Object.entries(db.sessions)) {
      if (session.userId === admin.id) delete db.sessions[sessionToken];
    }
    changed = true;
  }
  if (changed) saveDb(db);
  return db;
}

function saveDb(db) {
  fs.writeFileSync(DB_FILE, `${JSON.stringify(db, null, 2)}\n`);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  const [salt, expected] = String(storedHash).split(":");
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expectedBuffer = Buffer.from(expected, "hex");
  return expectedBuffer.length === actual.length && crypto.timingSafeEqual(actual, expectedBuffer);
}

function publicUser(user) {
  if (!user) return null;
  const displayName = user.displayName || user.username;
  return {
    id: user.id,
    username: displayName,
    displayName,
    role: user.role,
    avatar: user.avatar || "",
    authProvider: user.authProvider || (user.steamId ? "steam" : "password"),
    balance: roundMoney(user.balance),
    createdAt: user.createdAt
  };
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  return Object.fromEntries(
    header
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const eq = part.indexOf("=");
        return [decodeURIComponent(part.slice(0, eq)), decodeURIComponent(part.slice(eq + 1))];
      })
  );
}

function getSession(req, db) {
  const token = parseCookies(req).session;
  if (!token || !db.sessions[token]) return { token: null, user: null };

  const session = db.sessions[token];
  if (Date.now() > session.expiresAt) {
    delete db.sessions[token];
    saveDb(db);
    return { token: null, user: null };
  }

  const user = db.users.find((candidate) => candidate.id === session.userId);
  return { token, user };
}

function createSession(res, db, user) {
  const token = crypto.randomBytes(32).toString("hex");
  const secureCookie = IS_PRODUCTION ? "; Secure" : "";
  db.sessions[token] = {
    userId: user.id,
    createdAt: Date.now(),
    expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 7
  };
  res.setHeader(
    "Set-Cookie",
    `session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 7}${secureCookie}`
  );
}

function clearSession(res) {
  res.setHeader("Set-Cookie", "session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
}

function requestOrigin(req) {
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
  const proto = forwardedProto || "http";
  const host = forwardedHost || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function redirect(res, location) {
  setSecurityHeaders(res);
  res.writeHead(302, { Location: location, "Cache-Control": "no-store" });
  res.end();
}

function steamLoginUrl(req) {
  const origin = requestOrigin(req);
  const returnTo = `${origin}/api/auth/steam/callback`;
  const params = new URLSearchParams({
    "openid.ns": OPENID_NS,
    "openid.mode": "checkid_setup",
    "openid.return_to": returnTo,
    "openid.realm": origin,
    "openid.identity": OPENID_IDENTIFIER_SELECT,
    "openid.claimed_id": OPENID_IDENTIFIER_SELECT
  });
  return `${STEAM_OPENID_ENDPOINT}?${params.toString()}`;
}

function extractSteamId(callbackUrl) {
  const claimedId = callbackUrl.searchParams.get("openid.claimed_id") || callbackUrl.searchParams.get("openid.identity") || "";
  const match = claimedId.match(/^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{15,25})$/);
  return match ? match[1] : null;
}

async function verifySteamOpenId(callbackUrl) {
  if (callbackUrl.searchParams.get("openid.mode") !== "id_res") return false;
  const endpoint = callbackUrl.searchParams.get("openid.op_endpoint") || "";
  if (endpoint && ![STEAM_OPENID_ENDPOINT, "https://steamcommunity.com/openid/"].includes(endpoint)) return false;

  const params = new URLSearchParams();
  for (const [key, value] of callbackUrl.searchParams) {
    if (key.startsWith("openid.")) params.append(key, value);
  }
  params.set("openid.mode", "check_authentication");

  const response = await fetch(STEAM_OPENID_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString()
  });
  const text = await response.text();
  return response.ok && text.includes("is_valid:true");
}

function decodeXmlText(value) {
  return String(value || "")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'");
}

async function fetchSteamProfile(steamId) {
  try {
    const response = await fetch(`https://steamcommunity.com/profiles/${steamId}/?xml=1`, {
      headers: { "User-Agent": "VirtualUpgrader/1.0" }
    });
    if (!response.ok) return {};
    const xml = await response.text();
    const personaName = decodeXmlText(xml.match(/<steamID><!\[CDATA\[(.*?)\]\]><\/steamID>/)?.[1] || "");
    const avatar = decodeXmlText(xml.match(/<avatarFull><!\[CDATA\[(.*?)\]\]><\/avatarFull>/)?.[1] || "");
    return {
      displayName: personaName.trim().slice(0, 40),
      avatar: avatar.trim().slice(0, 260)
    };
  } catch {
    return {};
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > MAX_JSON_BODY_BYTES) {
        reject(new Error("Слишком большой запрос"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Некорректный JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  setSecurityHeaders(res);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function activeSkins(db) {
  return db.skins
    .filter((skin) => skin.active !== false)
    .map(withSkinAssetVersion)
    .sort((a, b) => a.price - b.price);
}

function inventoryFor(db, userId) {
  return db.inventory
    .filter((item) => item.userId === userId)
    .map((item) => ({
      ...item,
      skin: withSkinAssetVersion(db.skins.find((skin) => skin.id === item.skinId))
    }))
    .filter((item) => item.skin)
    .sort((a, b) => new Date(b.acquiredAt) - new Date(a.acquiredAt));
}

function withSkinAssetVersion(skin) {
  if (!skin) return null;
  const image = String(skin.image || "");
  if (!image.startsWith("/assets/skins/")) return { ...skin };
  return { ...skin, image: `${image.split("?")[0]}?v=${SKIN_ASSET_VERSION}` };
}

function historyWithUsers(db, rows) {
  return rows.map((row) => ({
    ...row,
    userName: playerName(db.users.find((candidate) => candidate.id === row.userId))
  }));
}

function playerName(user) {
  return user?.displayName || user?.username || "unknown";
}

function profileStatsFor(db, user, inventory) {
  if (!user) return null;
  const rows = db.history.filter((row) => row.userId === user.id);
  const upgrades = rows.filter((row) => row.type === "upgrade");
  const wins = upgrades.filter((row) => row.success);
  const losses = upgrades.filter((row) => !row.success);
  const sales = rows.filter((row) => row.type === "sale");
  const promos = rows.filter((row) => row.type === "promo");
  const purchases = rows.filter((row) => row.type === "purchase");
  const inventoryValue = inventory.reduce((sum, item) => sum + Number(item.skin?.price || 0), 0);
  const wagered = upgrades.reduce((sum, row) => sum + Number(row.sourcePrice || 0), 0);
  const wonValue = wins.reduce((sum, row) => sum + Number(row.targetPrice || 0), 0);
  const lostValue = losses.reduce((sum, row) => sum + Number(row.sourcePrice || 0), 0);
  const spent = purchases.reduce((sum, row) => sum + Number(row.targetPrice || 0), 0);
  const sold = sales.reduce((sum, row) => sum + Number(row.targetPrice || 0), 0);
  const bestWin = wins.sort((a, b) => Number(b.targetPrice || 0) - Number(a.targetPrice || 0))[0] || null;

  return {
    userId: user.id,
    displayName: playerName(user),
    role: user.role,
    avatar: user.avatar || "",
    joinedAt: user.createdAt,
    balance: roundMoney(user.balance),
    inventoryCount: inventory.length,
    inventoryValue: roundMoney(inventoryValue),
    totalUpgrades: upgrades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: upgrades.length ? roundMoney((wins.length / upgrades.length) * 100) : 0,
    wagered: roundMoney(wagered),
    wonValue: roundMoney(wonValue),
    lostValue: roundMoney(lostValue),
    upgradeProfit: roundMoney(wonValue - lostValue),
    spent: roundMoney(spent),
    sold: roundMoney(sold),
    promoCount: promos.length,
    bestWin: bestWin
      ? {
          name: bestWin.targetName,
          price: roundMoney(bestWin.targetPrice || 0),
          createdAt: bestWin.createdAt
        }
      : null
  };
}

function allProfileStatsFor(db) {
  return db.users
    .map((candidate) => profileStatsFor(db, candidate, inventoryFor(db, candidate.id)))
    .filter(Boolean)
    .sort((a, b) => b.totalUpgrades - a.totalUpgrades || b.inventoryValue - a.inventoryValue);
}

function adminUpgradeTweaks(db) {
  return (db.upgradeTweaks || [])
    .slice(-80)
    .reverse()
    .map((tweak) => ({
      ...tweak,
      userName: playerName(db.users.find((candidate) => candidate.id === tweak.userId)),
      createdByName: playerName(db.users.find((candidate) => candidate.id === tweak.createdBy))
    }));
}

function activeUpgradeTweak(db, userId) {
  return (db.upgradeTweaks || [])
    .filter((tweak) => tweak.userId === userId && tweak.active !== false && Number(tweak.usesLeft || 0) > 0)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] || null;
}

function consumeUpgradeTweak(tweak) {
  if (!tweak) return;
  tweak.usesLeft = Math.max(0, Math.floor(Number(tweak.usesLeft || 0)) - 1);
  tweak.appliedCount = Math.max(0, Math.floor(Number(tweak.appliedCount || 0))) + 1;
  tweak.lastUsedAt = new Date().toISOString();
  if (tweak.usesLeft <= 0) {
    tweak.active = false;
    tweak.finishedAt = tweak.lastUsedAt;
  }
}

function rollBelow(chance) {
  const max = Math.max(1, Math.floor(Number(chance || 0) * 100));
  return roundMoney(crypto.randomInt(0, max) / 100);
}

function rollAbove(chance) {
  const min = Math.min(9999, Math.max(0, Math.ceil(Number(chance || 0) * 100)));
  if (min >= 9999) return 99.99;
  return roundMoney(crypto.randomInt(min, 10000) / 100);
}

function resolveUpgradeOutcome(baseChance, tweak) {
  let chance = Math.max(0, Math.min(95, roundMoney(baseChance)));
  let roll = roundMoney(crypto.randomInt(0, 10000) / 100);
  let success = roll < chance;

  if (!tweak) return { chance, roll, success };

  if (tweak.mode === "force_win") {
    roll = rollBelow(chance);
    success = true;
  } else if (tweak.mode === "force_loss") {
    roll = rollAbove(chance);
    success = false;
  } else if (tweak.mode === "chance_override") {
    chance = Math.max(0, Math.min(95, roundMoney(tweak.chance)));
    roll = roundMoney(crypto.randomInt(0, 10000) / 100);
    success = roll < chance;
  }

  return { chance, roll, success };
}

function stateFor(db, user) {
  const inventory = user ? inventoryFor(db, user.id) : [];
  return {
    user: publicUser(user),
    skins: activeSkins(db),
    inventory,
    config: db.meta,
    profile: user ? profileStatsFor(db, user, inventory) : null,
    profiles: user ? allProfileStatsFor(db) : [],
    history: user
      ? historyWithUsers(db, db.history.filter((row) => row.userId === user.id).slice(-25).reverse())
      : [],
    globalHistory: historyWithUsers(db, db.history.filter((row) => row.type === "upgrade").slice(-50).reverse())
  };
}

function requireUser(req, res, db) {
  const session = getSession(req, db);
  if (!session.user) {
    sendError(res, 401, "Нужно войти в аккаунт");
    return null;
  }
  return session.user;
}

function requireAdmin(req, res, db) {
  const user = requireUser(req, res, db);
  if (!user) return null;
  if (user.role !== "admin") {
    sendError(res, 403, "Нужны права администратора");
    return null;
  }
  return user;
}

async function handleApi(req, res, pathname) {
  if (req.method === "OPTIONS") {
    setSecurityHeaders(res);
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
    return;
  }

  if (!guardApiRequest(req, res, pathname)) return;

  const db = loadDb();
  const { user, token } = getSession(req, db);

  try {
    if (req.method === "GET" && pathname === "/api/me") {
      sendJson(res, 200, stateFor(db, user));
      return;
    }

    if (req.method === "GET" && pathname === "/api/auth/steam") {
      redirect(res, steamLoginUrl(req));
      return;
    }

    if (req.method === "GET" && pathname === "/api/auth/steam/callback") {
      const callbackUrl = new URL(req.url, requestOrigin(req));
      const steamId = extractSteamId(callbackUrl);
      if (!steamId || !(await verifySteamOpenId(callbackUrl))) {
        redirect(res, "/?steam=error");
        return;
      }

      const profile = await fetchSteamProfile(steamId);
      let steamUser = db.users.find((candidate) => candidate.steamId === steamId);
      if (!steamUser) {
        const displayName = profile.displayName || "Steam игрок";
        steamUser = {
          id: makeId("user"),
          username: `steam_${sha256(steamId).slice(0, 12)}`,
          displayName,
          avatar: profile.avatar || "",
          steamId,
          authProvider: "steam",
          passwordHash: "",
          role: "player",
          balance: roundMoney(db.meta.startBalance),
          createdAt: new Date().toISOString()
        };
        db.users.push(steamUser);
      } else {
        steamUser.displayName = profile.displayName || steamUser.displayName || "Steam игрок";
        steamUser.avatar = profile.avatar || steamUser.avatar || "";
        steamUser.authProvider = "steam";
      }

      createSession(res, db, steamUser);
      saveDb(db);
      redirect(res, "/");
      return;
    }

    if (req.method === "POST" && pathname === "/api/register") {
      sendError(res, 403, "Регистрация доступна только через Steam");
      return;
    }

    if (req.method === "POST" && pathname === "/api/login") {
      const body = await readJson(req);
      const username = String(body.username || "").trim().toLowerCase();
      const password = String(body.password || "");
      const nextUser = db.users.find((candidate) => candidate.username === username);
      if (!nextUser || !verifyPassword(password, nextUser.passwordHash)) {
        sendError(res, 401, "Неверный логин или пароль");
        return;
      }
      createSession(res, db, nextUser);
      saveDb(db);
      sendJson(res, 200, stateFor(db, nextUser));
      return;
    }

    if (req.method === "POST" && pathname === "/api/logout") {
      if (token) delete db.sessions[token];
      clearSession(res);
      saveDb(db);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "POST" && pathname === "/api/balance/top-up") {
      const nextUser = requireUser(req, res, db);
      if (!nextUser) return;
      const amount = Math.max(1, roundMoney(db.meta?.startBalance || 100));
      nextUser.balance = roundMoney(nextUser.balance + amount);
      saveDb(db);
      sendJson(res, 200, { ...stateFor(db, nextUser), topUpAmount: amount });
      return;
    }

    if (req.method === "POST" && pathname === "/api/shop/buy") {
      const nextUser = requireUser(req, res, db);
      if (!nextUser) return;
      const body = await readJson(req);
      const skin = activeSkins(db).find((candidate) => candidate.id === body.skinId);
      if (!skin) {
        sendError(res, 404, "Скин не найден");
        return;
      }
      if (roundMoney(nextUser.balance) < skin.price) {
        sendError(res, 400, "Недостаточно виртуальных рублей");
        return;
      }
      nextUser.balance = roundMoney(nextUser.balance - skin.price);
      db.inventory.push({
        id: makeId("item"),
        userId: nextUser.id,
        skinId: skin.id,
        source: "shop",
        pricePaid: skin.price,
        acquiredAt: new Date().toISOString()
      });
      db.history.push({
        id: makeId("buy"),
        type: "purchase",
        userId: nextUser.id,
        createdAt: new Date().toISOString(),
        sourceName: "Магазин",
        sourcePrice: 0,
        targetName: skin.name,
        targetPrice: skin.price,
        success: true,
        chance: 100,
        roll: 0
      });
      saveDb(db);
      sendJson(res, 200, stateFor(db, nextUser));
      return;
    }

    if (req.method === "POST" && pathname === "/api/inventory/sell") {
      const nextUser = requireUser(req, res, db);
      if (!nextUser) return;
      const body = await readJson(req);
      const index = db.inventory.findIndex((item) => item.id === body.itemId && item.userId === nextUser.id);
      if (index === -1) {
        sendError(res, 404, "Предмет не найден");
        return;
      }
      const item = db.inventory[index];
      const skin = db.skins.find((candidate) => candidate.id === item.skinId);
      const sellValue = roundMoney((skin?.price || 0) * 0.85);
      db.inventory.splice(index, 1);
      nextUser.balance = roundMoney(nextUser.balance + sellValue);
      db.history.push({
        id: makeId("sale"),
        type: "sale",
        userId: nextUser.id,
        createdAt: new Date().toISOString(),
        sourceName: skin?.name || "Unknown",
        sourcePrice: skin?.price || 0,
        targetName: "Продажа",
        targetPrice: sellValue,
        success: true,
        chance: 100,
        roll: 0
      });
      saveDb(db);
      sendJson(res, 200, stateFor(db, nextUser));
      return;
    }

    if (req.method === "POST" && pathname === "/api/inventory/sell-many") {
      const nextUser = requireUser(req, res, db);
      if (!nextUser) return;
      const body = await readJson(req);
      const requestedIds = new Set(Array.isArray(body.itemIds) ? body.itemIds.map(String) : []);
      const itemsToSell = db.inventory.filter(
        (item) => item.userId === nextUser.id && (body.all === true || requestedIds.has(item.id))
      );
      if (!itemsToSell.length) {
        sendError(res, 400, "РќРµС‡РµРіРѕ РїСЂРѕРґР°РІР°С‚СЊ");
        return;
      }

      const itemIds = new Set(itemsToSell.map((item) => item.id));
      const sourcePrice = roundMoney(
        itemsToSell.reduce((sum, item) => {
          const skin = db.skins.find((candidate) => candidate.id === item.skinId);
          return sum + Number(skin?.price || 0);
        }, 0)
      );
      const sellValue = roundMoney(sourcePrice * 0.85);

      db.inventory = db.inventory.filter((item) => !itemIds.has(item.id));
      nextUser.balance = roundMoney(nextUser.balance + sellValue);
      db.history.push({
        id: makeId("sale"),
        type: "sale",
        userId: nextUser.id,
        createdAt: new Date().toISOString(),
        sourceName: `РџСЂРѕРґР°Р¶Р° ${itemsToSell.length} С€С‚.`,
        sourcePrice,
        targetName: "Р‘Р°Р»Р°РЅСЃ",
        targetPrice: sellValue,
        success: true,
        chance: 100,
        roll: 0
      });

      saveDb(db);
      sendJson(res, 200, stateFor(db, nextUser));
      return;
    }

    if (req.method === "POST" && pathname === "/api/promo/apply") {
      const nextUser = requireUser(req, res, db);
      if (!nextUser) return;
      const body = await readJson(req);
      const code = String(body.code || "").trim().toUpperCase();
      const promo = db.promoCodes.find((candidate) => candidate.code === code);
      if (!promo || promo.active === false) {
        sendError(res, 404, "РџСЂРѕРјРѕРєРѕРґ РЅРµ РЅР°Р№РґРµРЅ");
        return;
      }
      promo.usedBy = Array.isArray(promo.usedBy) ? promo.usedBy : [];
      if (promo.usedBy.includes(nextUser.id)) {
        sendError(res, 400, "РўС‹ СѓР¶Рµ РёСЃРїРѕР»СЊР·РѕРІР°Р» СЌС‚РѕС‚ РїСЂРѕРјРѕРєРѕРґ");
        return;
      }
      if (promo.maxUses && promo.usedBy.length >= promo.maxUses) {
        sendError(res, 400, "Р›РёРјРёС‚ РїСЂРѕРјРѕРєРѕРґР° РёСЃС‡РµСЂРїР°РЅ");
        return;
      }

      let rewardText = "";
      if (promo.rewardType === "skin") {
        const skin = activeSkins(db).find((candidate) => candidate.id === promo.skinId);
        if (!skin) {
          sendError(res, 400, "РЎРєРёРЅ РёР· РїСЂРѕРјРѕРєРѕРґР° РЅРµРґРѕСЃС‚СѓРїРµРЅ");
          return;
        }
        db.inventory.push({
          id: makeId("item"),
          userId: nextUser.id,
          skinId: skin.id,
          source: "promo",
          pricePaid: 0,
          acquiredAt: new Date().toISOString()
        });
        rewardText = skin.name;
      } else {
        const amount = Math.max(0, roundMoney(promo.amount || 0));
        nextUser.balance = roundMoney(nextUser.balance + amount);
        rewardText = `${amount} RUB`;
      }

      promo.usedBy.push(nextUser.id);
      db.history.push({
        id: makeId("promo"),
        type: "promo",
        userId: nextUser.id,
        createdAt: new Date().toISOString(),
        sourceName: `Promo ${promo.code}`,
        sourcePrice: 0,
        targetName: rewardText,
        targetPrice: promo.rewardType === "balance" ? roundMoney(promo.amount || 0) : 0,
        success: true,
        chance: 100,
        roll: 0
      });

      saveDb(db);
      sendJson(res, 200, stateFor(db, nextUser));
      return;
    }

    if (req.method === "POST" && pathname === "/api/upgrade") {
      const nextUser = requireUser(req, res, db);
      if (!nextUser) return;
      const body = await readJson(req);
      const sourceIndex = db.inventory.findIndex((item) => item.id === body.itemId && item.userId === nextUser.id);
      const targetSkin = activeSkins(db).find((skin) => skin.id === body.targetSkinId);

      if (sourceIndex === -1) {
        sendError(res, 404, "Предмет для апгрейда не найден");
        return;
      }
      if (!targetSkin) {
        sendError(res, 404, "Целевой скин не найден");
        return;
      }

      const sourceItem = db.inventory[sourceIndex];
      const sourceSkin = db.skins.find((skin) => skin.id === sourceItem.skinId);
      if (!sourceSkin) {
        sendError(res, 400, "Исходный скин поврежден");
        return;
      }
      if (targetSkin.price <= sourceSkin.price) {
        sendError(res, 400, "Выбери цель дороже текущего скина");
        return;
      }

      const baseChance = Math.min(
        95,
        roundMoney((sourceSkin.price / targetSkin.price) * (100 - Number(db.meta.houseEdge || 5)))
      );
      const activeTweak = activeUpgradeTweak(db, nextUser.id);
      const { chance, roll, success } = resolveUpgradeOutcome(baseChance, activeTweak);
      consumeUpgradeTweak(activeTweak);
      const serverSeed = crypto.randomBytes(24).toString("hex");

      db.inventory.splice(sourceIndex, 1);
      let receivedItem = null;
      if (success) {
        receivedItem = {
          id: makeId("item"),
          userId: nextUser.id,
          skinId: targetSkin.id,
          source: "upgrade",
          pricePaid: 0,
          acquiredAt: new Date().toISOString()
        };
        db.inventory.push(receivedItem);
      }

      const historyRow = {
        id: makeId("upg"),
        type: "upgrade",
        userId: nextUser.id,
        createdAt: new Date().toISOString(),
        sourceName: sourceSkin.name,
        sourcePrice: sourceSkin.price,
        targetName: targetSkin.name,
        targetPrice: targetSkin.price,
        chance,
        roll,
        success,
        seedHash: sha256(serverSeed),
        serverSeed
      };
      db.history.push(historyRow);
      saveDb(db);
      sendJson(res, 200, {
        ...stateFor(db, nextUser),
        result: historyRow,
        receivedItem
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/admin") {
      const admin = requireAdmin(req, res, db);
      if (!admin) return;
      sendJson(res, 200, {
        users: db.users.map((candidate) => ({
          ...publicUser(candidate),
          inventoryCount: db.inventory.filter((item) => item.userId === candidate.id).length
        })),
        skins: db.skins,
        config: db.meta,
        promoCodes: db.promoCodes,
        upgradeTweaks: adminUpgradeTweaks(db),
        history: historyWithUsers(db, db.history.slice(-80).reverse())
      });
      return;
    }

    if (req.method === "POST" && pathname === "/api/admin/config") {
      const admin = requireAdmin(req, res, db);
      if (!admin) return;
      const body = await readJson(req);
      if (body.houseEdge !== undefined) {
        db.meta.houseEdge = Math.max(0, Math.min(30, roundMoney(body.houseEdge)));
      }
      if (body.startBalance !== undefined) {
        db.meta.startBalance = Math.max(0, Math.min(100000, roundMoney(body.startBalance)));
      }
      saveDb(db);
      sendJson(res, 200, { ok: true, config: db.meta });
      return;
    }

    if (req.method === "POST" && pathname === "/api/admin/user") {
      const admin = requireAdmin(req, res, db);
      if (!admin) return;
      const body = await readJson(req);
      const target = db.users.find((candidate) => candidate.id === body.userId);
      if (!target) {
        sendError(res, 404, "Пользователь не найден");
        return;
      }
      if (body.balance !== undefined) {
        target.balance = Math.max(0, Math.min(1000000, roundMoney(body.balance)));
      }
      if (body.role === "admin" || body.role === "player") {
        target.role = body.role;
      }
      saveDb(db);
      sendJson(res, 200, { ok: true, user: publicUser(target) });
      return;
    }

    if (req.method === "POST" && pathname === "/api/admin/tweak") {
      const admin = requireAdmin(req, res, db);
      if (!admin) return;
      const body = await readJson(req);
      const target = db.users.find((candidate) => candidate.id === body.userId);
      if (!target) {
        sendError(res, 404, "Пользователь не найден");
        return;
      }

      const now = new Date().toISOString();
      for (const tweak of db.upgradeTweaks) {
        if (tweak.userId === target.id && tweak.active !== false && Number(tweak.usesLeft || 0) > 0) {
          tweak.active = false;
          tweak.usesLeft = 0;
          tweak.replacedAt = now;
          tweak.replacedBy = admin.id;
        }
      }

      if (body.clear === true) {
        saveDb(db);
        sendJson(res, 200, { ok: true, upgradeTweaks: adminUpgradeTweaks(db) });
        return;
      }

      const mode = String(body.mode || "force_win");
      if (!["force_win", "force_loss", "chance_override"].includes(mode)) {
        sendError(res, 400, "Выбери режим подкрутки");
        return;
      }

      const usesTotal = Math.max(1, Math.min(50, Math.floor(Number(body.uses || 1))));
      const tweak = {
        id: makeId("tweak"),
        userId: target.id,
        mode,
        chance: Math.max(0, Math.min(95, roundMoney(body.chance ?? 95))),
        usesTotal,
        usesLeft: usesTotal,
        appliedCount: 0,
        active: true,
        note: String(body.note || "").trim().slice(0, 120),
        createdBy: admin.id,
        createdAt: now
      };

      db.upgradeTweaks.push(tweak);
      saveDb(db);
      sendJson(res, 200, { ok: true, tweak, upgradeTweaks: adminUpgradeTweaks(db) });
      return;
    }

    if (req.method === "POST" && pathname === "/api/admin/skin") {
      const admin = requireAdmin(req, res, db);
      if (!admin) return;
      const body = await readJson(req);
      const existing = db.skins.find((skin) => skin.id === body.id);
      const nextSkin = existing || {
        id: String(body.id || body.name || makeId("skin"))
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 40),
        image: "/assets/skins/matte-service.png",
        accent: "#38d7ee",
        active: true
      };

      nextSkin.name = String(body.name || nextSkin.name || "New Skin").slice(0, 80);
      nextSkin.rarity = String(body.rarity || nextSkin.rarity || "Common").slice(0, 32);
      nextSkin.category = String(body.category || nextSkin.category || "Weapon").slice(0, 32);
      nextSkin.price = Math.max(1, Math.min(1000000, roundMoney(body.price ?? nextSkin.price ?? 1)));
      nextSkin.image = String(body.image || nextSkin.image || "/assets/skins/matte-service.png");
      nextSkin.accent = String(body.accent || nextSkin.accent || "#38d7ee").slice(0, 16);
      nextSkin.active = body.active !== false;

      if (!existing) db.skins.push(nextSkin);
      saveDb(db);
      sendJson(res, 200, { ok: true, skin: nextSkin });
      return;
    }

    if (req.method === "POST" && pathname === "/api/admin/promo") {
      const admin = requireAdmin(req, res, db);
      if (!admin) return;
      const body = await readJson(req);
      const code = String(body.code || "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, "")
        .slice(0, 24);
      if (code.length < 3) {
        sendError(res, 400, "РљРѕРґ РґРѕР»Р¶РµРЅ Р±С‹С‚СЊ РЅРµ РєРѕСЂРѕС‡Рµ 3 СЃРёРјРІРѕР»РѕРІ");
        return;
      }

      const existing = db.promoCodes.find((promo) => promo.code === code);
      const promo = existing || {
        id: makeId("promo"),
        code,
        usedBy: [],
        createdAt: new Date().toISOString()
      };

      promo.rewardType = body.rewardType === "skin" ? "skin" : "balance";
      promo.amount = Math.max(0, Math.min(1000000, roundMoney(body.amount || 0)));
      promo.skinId = promo.rewardType === "skin" ? String(body.skinId || "") : null;
      promo.maxUses = Math.max(1, Math.min(100000, Math.floor(Number(body.maxUses || 1))));
      promo.active = body.active !== false;
      promo.updatedAt = new Date().toISOString();

      if (promo.rewardType === "skin" && !db.skins.some((skin) => skin.id === promo.skinId)) {
        sendError(res, 400, "Р’С‹Р±РµСЂРё СЃРєРёРЅ РґР»СЏ РїСЂРѕРјРѕРєРѕРґР°");
        return;
      }
      if (!existing) db.promoCodes.push(promo);
      saveDb(db);
      sendJson(res, 200, { ok: true, promo });
      return;
    }

    sendError(res, 404, "API endpoint not found");
  } catch (error) {
    sendError(res, 500, error.message || "Ошибка сервера");
  }
}

function serveStatic(req, res, pathname) {
  let requested;
  try {
    requested = decodeURIComponent(pathname === "/" ? "/index.html" : pathname);
  } catch {
    setSecurityHeaders(res);
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad request");
    return;
  }

  const normalized = path.normalize(requested).replace(/^[/\\]+/, "");
  const publicRoot = path.resolve(PUBLIC_DIR);
  const filePath = path.resolve(PUBLIC_DIR, normalized);
  if (filePath !== publicRoot && !filePath.startsWith(publicRoot + path.sep)) {
    setSecurityHeaders(res);
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      const shouldFallbackToIndex = path.extname(filePath) === "";
      if (!shouldFallbackToIndex) {
        setSecurityHeaders(res);
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }

      fs.readFile(path.join(publicRoot, "index.html"), (fallbackError, fallback) => {
        if (fallbackError) {
          setSecurityHeaders(res);
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Not found");
          return;
        }
        setSecurityHeaders(res);
        res.writeHead(200, { "Content-Type": mimeTypes[".html"] });
        res.end(fallback);
      });
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const noStore = [".html", ".css", ".js", ".png"].includes(ext);
    setSecurityHeaders(res);
    res.writeHead(200, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": noStore ? "no-store" : "public, max-age=3600"
    });
    res.end(content);
  });
}

ensureDb();

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `localhost:${PORT}`}`);
  if (url.pathname.startsWith("/api/")) {
    handleApi(req, res, url.pathname);
    return;
  }
  serveStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`UPPER is running at http://localhost:${PORT}`);
});
