// server/index.ts
import "dotenv/config";

// server/app.ts
import crypto3 from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
import express from "express";

// server/db.ts
import crypto2 from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// server/schema.ts
var SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price REAL NOT NULL,
  short_description TEXT NOT NULL,
  description TEXT NOT NULL,
  image TEXT,
  svg_variant TEXT,
  note TEXT,
  materials TEXT NOT NULL,
  dimensions TEXT NOT NULL,
  weight TEXT NOT NULL,
  origin TEXT NOT NULL,
  care TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
CREATE INDEX IF NOT EXISTS idx_products_price ON products(price);

CREATE TABLE IF NOT EXISTS product_variants (
  product_id TEXT NOT NULL,
  id TEXT NOT NULL,
  label TEXT NOT NULL,
  swatch_hex TEXT NOT NULL,
  price_delta REAL NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, id),
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  saved_address_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  customer_email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL,
  subtotal REAL NOT NULL,
  shipping_cost REAL NOT NULL,
  tax REAL NOT NULL,
  total REAL NOT NULL,
  delivery_method TEXT NOT NULL CHECK (delivery_method IN ('standard', 'express')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('card', 'cod')),
  payment_summary TEXT NOT NULL,
  shipping_address_json TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer_email ON orders(customer_email);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  variant_label TEXT NOT NULL,
  sku TEXT NOT NULL,
  unit_price REAL NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  image TEXT,
  svg_variant TEXT,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);

CREATE TABLE IF NOT EXISTS carts (
  cart_key TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (cart_key, product_id, variant_id),
  FOREIGN KEY (product_id, variant_id) REFERENCES product_variants(product_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_carts_cart_key ON carts(cart_key);
`;

// server/utils/crypto.ts
import crypto from "node:crypto";
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPassword(password, storedHash) {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuffer = Buffer.from(keyHex, "hex");
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuffer.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuffer, derived);
  } catch {
    return false;
  }
}
function signPayload(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}
function verifySignedPayload(token, secret) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;
  try {
    const expectedSig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
    const sigBuf = Buffer.from(signature, "utf8");
    const expectedBuf = Buffer.from(expectedSig, "utf8");
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (typeof parsed.exp === "number" && Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
function generateId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

// server/seed.ts
var FREE_SHIPPING_THRESHOLD = 150;
var STANDARD_SHIPPING_FEE = 12;
var EXPRESS_SHIPPING_FEE = 24;
var TAX_RATE = 0.08;
var INITIAL_PRODUCTS = [
  {
    id: "kronos-brass-lamp",
    sku: "SLV-LGT-014",
    name: "Kronos Articulated Desk Lamp",
    category: "Lighting",
    price: 245,
    shortDescription: "Weighted brushed brass base with matte charcoal directional shade and warm 2700K LED.",
    description: "Machined from solid naval brass and anodized spun aluminum, the Kronos Desk Lamp casts glare-free directional task light across your workspace. Its balanced cylindrical head rotates 320 degrees on a precision friction hinge, paired with a braided linen cord and rotary dimmer.",
    image: "/src/assets/images/product_brass_lamp_1797423777631.jpg",
    note: "Limited Run",
    materials: "Solid brushed brass, powder-coated aluminum, braided textile cord",
    dimensions: "140 mm base \xD7 420 mm height",
    weight: "2.4 kg",
    origin: "Copenhagen Studio",
    care: "Wipe with a dry microfiber cloth. Avoid abrasive brass polishes on the clear-coated base.",
    variants: [
      { id: "brass-charcoal", label: "Brushed Brass / Charcoal", swatchHex: "#C4A462", priceDelta: 0, stock: 12 },
      { id: "brass-alabaster", label: "Brushed Brass / Alabaster", swatchHex: "#E5E2DC", priceDelta: 15, stock: 7 }
    ]
  },
  {
    id: "skagen-stoneware-carafe",
    sku: "SLV-TBL-028",
    name: "Skagen Stoneware Carafe Set",
    category: "Tableware",
    price: 118,
    shortDescription: "Wheel-thrown speckled stoneware carafe with fitted lid and two matching tumblers.",
    description: "Fired twice at 1240\xB0C in small kiln batches, the Skagen Carafe Set pairs raw tactile stoneware exteriors with a smooth food-safe mineral glaze inside. Ideal for bedside water service, cold-brew infusion, or dining table pouring.",
    image: "/src/assets/images/product_ceramic_carafe_1797423778467.jpg",
    note: "In Stock",
    materials: "High-fire speckled stoneware, satin interior mineral glaze",
    dimensions: "Carafe 950 ml (215 mm H) \xB7 Tumblers 220 ml each",
    weight: "1.15 kg",
    origin: "Bornholm Kiln",
    care: "Dishwasher safe on gentle cycle; hand washing recommended to preserve matte surface.",
    variants: [
      { id: "alabaster-matte", label: "Matte Alabaster", swatchHex: "#EAE7E1", priceDelta: 0, stock: 18 },
      { id: "mineral-slate", label: "Mineral Slate", swatchHex: "#64686B", priceDelta: 0, stock: 9 }
    ]
  },
  {
    id: "nord-walnut-valet",
    sku: "SLV-OBJ-041",
    name: "Nord Milled Walnut Valet Tray",
    category: "Objects",
    price: 92,
    shortDescription: "CNC-carved solid American walnut tray with divided pockets for instruments and keys.",
    description: "Milled from a single billet of kiln-dried American black walnut and hand-rubbed with cold-pressed tung oil, the Nord Valet organizes fountain pens, spectacles, and daily carry items without visual clutter. Recessed felt pads underneath protect stone and wood surfaces.",
    image: "/src/assets/images/product_walnut_tray_1797423779735.jpg",
    note: "In Stock",
    materials: "FSC-certified American black walnut, Merino wool base pads",
    dimensions: "260 mm \xD7 165 mm \xD7 24 mm",
    weight: "0.58 kg",
    origin: "Portland Millwork",
    care: "Condition annually with food-safe beeswax or tung oil.",
    variants: [
      { id: "american-walnut", label: "American Walnut", swatchHex: "#5C3D2E", priceDelta: 0, stock: 24 },
      { id: "smoked-oak", label: "Smoked European Oak", swatchHex: "#3B322C", priceDelta: 10, stock: 11 }
    ]
  },
  {
    id: "kortrijk-linen-throw",
    sku: "SLV-TXT-009",
    name: "Kortrijk Heavyweight Linen Throw",
    category: "Textiles",
    price: 165,
    shortDescription: "Stonewashed 410 gsm Belgian flax throw with raw eyelash fringe and breathable drape.",
    description: "Woven from long-staple Belgian flax spun in Kortrijk, this substantial 410 gsm throw softens noticeably with every wash while retaining crisp architectural drape. Subtle yarn-dyed variations lend quiet depth across sofas and reading chairs.",
    image: "/src/assets/images/product_linen_throw_1797423779249.jpg",
    note: "In Stock",
    materials: "100% Belgian long-staple flax linen (410 gsm)",
    dimensions: "1450 mm \xD7 2000 mm",
    weight: "1.2 kg",
    origin: "Kortrijk Looms",
    care: "Machine wash cold gentle cycle; tumble dry low or line dry.",
    variants: [
      { id: "charcoal-slate", label: "Charcoal Slate", swatchHex: "#4B5056", priceDelta: 0, stock: 14 },
      { id: "undyed-flax", label: "Undyed Oatmeal Flax", swatchHex: "#CFC9BE", priceDelta: 0, stock: 8 }
    ]
  },
  {
    id: "astra-gooseneck-kettle",
    sku: "SLV-TBL-052",
    name: "Astra Precision Pour-Over Kettle",
    category: "Tableware",
    price: 158,
    shortDescription: "Variable-temperature stainless gooseneck kettle with counterbalanced walnut handle.",
    description: "Engineered for laminar flow control during manual coffee and tea extraction, the Astra Kettle features a 304 stainless steel body, solid walnut counterweighted handle, and concealed base thermostat accurate to within one degree Celsius.",
    image: "/src/assets/images/product_steel_kettle_1797423780254.jpg",
    note: "Bestseller",
    materials: "304 stainless steel, matte ceramic coating, solid walnut handle",
    dimensions: "1.0 L capacity \xB7 290 mm \xD7 150 mm \xD7 195 mm",
    weight: "1.35 kg",
    origin: "Tokyo Industrial Workshop",
    care: "Descale monthly with diluted citric acid; wipe exterior dry.",
    variants: [
      { id: "matte-charcoal", label: "Matte Charcoal / Walnut", swatchHex: "#27272A", priceDelta: 0, stock: 16 },
      { id: "brushed-steel", label: "Brushed Steel / Walnut", swatchHex: "#A1A1AA", priceDelta: 0, stock: 5 }
    ]
  },
  {
    id: "kvadrat-desk-clock",
    sku: "SLV-OBJ-063",
    name: "Kvadrat Analog Desk Clock",
    category: "Objects",
    price: 135,
    shortDescription: "Silent sweep quartz desk clock machined from bead-blasted aluminum with sapphire crystal.",
    description: "Inspired by mid-century Swiss railway instruments, the Kvadrat Desk Clock houses a silent continuous-sweep quartz movement inside a solid bead-blasted aluminum monolith. High-contrast indices ensure instant legibility from across the studio.",
    svgVariant: "desk-clock",
    note: "New Arrival",
    materials: "6061 bead-blasted aluminum, anti-reflective sapphire glass",
    dimensions: "110 mm \xD7 110 mm \xD7 44 mm",
    weight: "0.72 kg",
    origin: "Basel Precision Works",
    care: "Requires 1\xD7 AA battery (included). Clean glass with lens cloth.",
    variants: [
      { id: "silver-dial", label: "Anodized Silver / White Dial", swatchHex: "#D4D4D8", priceDelta: 0, stock: 10 },
      { id: "graphite-dial", label: "Graphite / Dark Dial", swatchHex: "#27272A", priceDelta: 15, stock: 6 }
    ]
  }
];
var DEMO_USER_EMAIL = "claire@ecommercestore.com";
function createInitialStore() {
  return {
    products: structuredClone(INITIAL_PRODUCTS),
    users: [
      {
        id: "usr_demo_claire",
        name: "Claire Lindqvist",
        email: DEMO_USER_EMAIL,
        passwordHash: hashPassword("solvik2026"),
        createdAt: "2026-01-15T10:00:00.000Z",
        savedAddress: {
          fullName: "Claire Lindqvist",
          email: DEMO_USER_EMAIL,
          phone: "+1 (503) 555-0194",
          street: "412 NW Couch Street, Suite 3B",
          city: "Portland",
          postalCode: "97209",
          country: "United States"
        }
      }
    ],
    orders: [],
    carts: {}
  };
}

// server/db.ts
function mapUserRow(row) {
  let savedAddress;
  if (row.saved_address_json) {
    try {
      savedAddress = JSON.parse(row.saved_address_json);
    } catch {
      savedAddress = void 0;
    }
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
    ...savedAddress ? { savedAddress } : {}
  };
}
function mapVariantRow(row) {
  return {
    id: row.id,
    label: row.label,
    swatchHex: row.swatch_hex,
    priceDelta: row.price_delta,
    stock: row.stock
  };
}
function mapProductRow(row, variants) {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    category: row.category,
    price: row.price,
    shortDescription: row.short_description,
    description: row.description,
    ...row.image ? { image: row.image } : {},
    ...row.svg_variant === "desk-clock" ? { svgVariant: "desk-clock" } : {},
    ...row.note ? { note: row.note } : {},
    materials: row.materials,
    dimensions: row.dimensions,
    weight: row.weight,
    origin: row.origin,
    care: row.care,
    variants
  };
}
function mapOrderRow(row, items) {
  return {
    id: row.id,
    userId: row.user_id,
    customerEmail: row.customer_email,
    createdAt: row.created_at,
    status: row.status,
    items,
    subtotal: row.subtotal,
    shippingCost: row.shipping_cost,
    tax: row.tax,
    total: row.total,
    deliveryMethod: row.delivery_method,
    paymentMethod: row.payment_method,
    paymentSummary: row.payment_summary,
    shippingAddress: JSON.parse(row.shipping_address_json)
  };
}
var StoreRepository = class {
  constructor(filePath) {
    this.txDepth = 0;
    this.filePath = filePath ?? process.env.DATABASE_PATH ?? process.env.STORE_DATA_PATH ?? path.resolve(process.cwd(), "server", "data", "store.db");
    if (this.filePath !== ":memory:") {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    this.db = new DatabaseSync(this.filePath);
    if (this.filePath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA_SQL);
    this.seedIfEmpty();
  }
  close() {
    this.db.close();
  }
  transaction(fn) {
    const depth = this.txDepth;
    if (depth === 0) {
      this.db.exec("BEGIN IMMEDIATE;");
    } else {
      this.db.exec(`SAVEPOINT sp_${depth};`);
    }
    this.txDepth += 1;
    try {
      const result = fn();
      if (depth === 0) {
        this.db.exec("COMMIT;");
      } else {
        this.db.exec(`RELEASE SAVEPOINT sp_${depth};`);
      }
      return result;
    } catch (err) {
      try {
        if (depth === 0) {
          this.db.exec("ROLLBACK;");
        } else {
          this.db.exec(`ROLLBACK TO SAVEPOINT sp_${depth};`);
          this.db.exec(`RELEASE SAVEPOINT sp_${depth};`);
        }
      } catch {
      }
      throw err;
    } finally {
      this.txDepth -= 1;
    }
  }
  seedIfEmpty() {
    this.transaction(() => {
      const productCountRow = this.db.prepare("SELECT COUNT(*) AS count FROM products").get();
      if (productCountRow.count === 0) {
        const insertProduct = this.db.prepare(`
          INSERT INTO products (
            id, sku, name, category, price, short_description, description,
            image, svg_variant, note, materials, dimensions, weight, origin, care, sort_order
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const insertVariant = this.db.prepare(`
          INSERT INTO product_variants (
            product_id, id, label, swatch_hex, price_delta, stock, sort_order
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        INITIAL_PRODUCTS.forEach((product, pIndex) => {
          insertProduct.run(
            product.id,
            product.sku,
            product.name,
            product.category,
            product.price,
            product.shortDescription,
            product.description,
            product.image ?? null,
            product.svgVariant ?? null,
            product.note ?? null,
            product.materials,
            product.dimensions,
            product.weight,
            product.origin,
            product.care,
            pIndex
          );
          product.variants.forEach((variant, vIndex) => {
            insertVariant.run(
              product.id,
              variant.id,
              variant.label,
              variant.swatchHex,
              variant.priceDelta,
              variant.stock,
              vIndex
            );
          });
        });
      }
      const userCountRow = this.db.prepare("SELECT COUNT(*) AS count FROM users").get();
      if (userCountRow.count === 0) {
        const initial = createInitialStore();
        const insertUser = this.db.prepare(`
          INSERT INTO users (id, name, email, password_hash, created_at, saved_address_json)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const user of initial.users) {
          insertUser.run(
            user.id,
            user.name,
            user.email.toLowerCase(),
            user.passwordHash,
            user.createdAt,
            user.savedAddress ? JSON.stringify(user.savedAddress) : null
          );
        }
      }
    });
  }
  resetAndReseed() {
    this.transaction(() => {
      this.db.exec(`
        DELETE FROM carts;
        DELETE FROM order_items;
        DELETE FROM orders;
        DELETE FROM product_variants;
        DELETE FROM products;
        DELETE FROM users;
      `);
    });
    this.seedIfEmpty();
  }
  getCounts() {
    const products = this.db.prepare("SELECT COUNT(*) AS count FROM products").get().count;
    const users = this.db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
    const orders = this.db.prepare("SELECT COUNT(*) AS count FROM orders").get().count;
    return { products, users, orders };
  }
  // -------------------- PRODUCTS --------------------
  listProducts(filter = {}) {
    const clauses = [];
    const params = [];
    const category = filter.category?.trim();
    if (category && category !== "All") {
      clauses.push("LOWER(category) = LOWER(?)");
      params.push(category);
    }
    const q = filter.q?.trim().toLowerCase();
    if (q) {
      const pattern = `%${q}%`;
      clauses.push(
        "(LOWER(name) LIKE ? OR LOWER(short_description) LIKE ? OR LOWER(category) LIKE ? OR LOWER(materials) LIKE ? OR LOWER(sku) LIKE ?)"
      );
      params.push(pattern, pattern, pattern, pattern, pattern);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    let orderSql = "ORDER BY sort_order ASC, name ASC";
    if (filter.sort === "price-asc") {
      orderSql = "ORDER BY price ASC, sort_order ASC";
    } else if (filter.sort === "price-desc") {
      orderSql = "ORDER BY price DESC, sort_order ASC";
    }
    const productRows = this.db.prepare(`SELECT * FROM products ${whereSql} ${orderSql}`).all(...params);
    if (productRows.length === 0) return [];
    const variantRows = this.db.prepare("SELECT * FROM product_variants ORDER BY sort_order ASC").all();
    const variantsByProduct = /* @__PURE__ */ new Map();
    for (const vRow of variantRows) {
      const list = variantsByProduct.get(vRow.product_id) ?? [];
      list.push(mapVariantRow(vRow));
      variantsByProduct.set(vRow.product_id, list);
    }
    return productRows.map(
      (pRow) => mapProductRow(pRow, variantsByProduct.get(pRow.id) ?? [])
    );
  }
  getProductById(productId) {
    const pRow = this.db.prepare("SELECT * FROM products WHERE id = ?").get(productId);
    if (!pRow) return null;
    const vRows = this.db.prepare("SELECT * FROM product_variants WHERE product_id = ? ORDER BY sort_order ASC").all(productId);
    return mapProductRow(pRow, vRows.map(mapVariantRow));
  }
  // -------------------- USERS --------------------
  findUserById(userId) {
    const row = this.db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
    return row ? mapUserRow(row) : null;
  }
  findUserByEmail(email) {
    const row = this.db.prepare("SELECT * FROM users WHERE LOWER(email) = LOWER(?)").get(email.trim());
    return row ? mapUserRow(row) : null;
  }
  createUser(input) {
    const normalizedEmail = input.email.trim().toLowerCase();
    this.db.prepare(
      `INSERT INTO users (id, name, email, password_hash, created_at, saved_address_json)
         VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      input.id,
      input.name,
      normalizedEmail,
      input.passwordHash,
      input.createdAt,
      input.savedAddress ? JSON.stringify(input.savedAddress) : null
    );
    return {
      id: input.id,
      name: input.name,
      email: normalizedEmail,
      passwordHash: input.passwordHash,
      createdAt: input.createdAt,
      ...input.savedAddress ? { savedAddress: input.savedAddress } : {}
    };
  }
  ensureDemoUser() {
    const existing = this.findUserByEmail(DEMO_USER_EMAIL);
    if (existing) return existing;
    return this.createUser({
      id: "usr_demo_claire",
      name: "Claire Lindqvist",
      email: DEMO_USER_EMAIL,
      passwordHash: hashPassword("solvik2026"),
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      savedAddress: {
        fullName: "Claire Lindqvist",
        email: DEMO_USER_EMAIL,
        phone: "+1 (503) 555-0194",
        street: "412 NW Couch Street, Suite 3B",
        city: "Portland",
        postalCode: "97209",
        country: "United States"
      }
    });
  }
  updateUserAddress(userId, address) {
    const target = this.findUserById(userId);
    if (!target) return null;
    const normalized = {
      ...address,
      fullName: address.fullName || target.name,
      email: address.email || target.email
    };
    this.db.prepare("UPDATE users SET saved_address_json = ? WHERE id = ?").run(JSON.stringify(normalized), userId);
    return {
      ...target,
      savedAddress: normalized
    };
  }
  // -------------------- CARTS --------------------
  getCartItems(cartKey) {
    const rows = this.db.prepare(
      `SELECT product_id, variant_id, quantity
         FROM carts
         WHERE cart_key = ?
         ORDER BY rowid ASC`
    ).all(cartKey);
    return rows.map((row) => ({
      productId: row.product_id,
      variantId: row.variant_id,
      quantity: row.quantity
    }));
  }
  replaceCartItems(cartKey, items) {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM carts WHERE cart_key = ?").run(cartKey);
      const upsert = this.db.prepare(`
        INSERT INTO carts (cart_key, product_id, variant_id, quantity, updated_at)
        VALUES (?, ?, ?, ?, datetime('now'))
        ON CONFLICT(cart_key, product_id, variant_id)
        DO UPDATE SET quantity = excluded.quantity, updated_at = datetime('now')
      `);
      const getVariant = this.db.prepare(
        "SELECT id, stock FROM product_variants WHERE product_id = ? ORDER BY sort_order ASC"
      );
      for (const raw of items) {
        if (!raw || typeof raw.productId !== "string") continue;
        const qty = Math.floor(Number(raw.quantity));
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const variants = getVariant.all(raw.productId);
        if (variants.length === 0) continue;
        const variant = (raw.variantId ? variants.find((v) => v.id === raw.variantId) : void 0) ?? variants[0];
        if (!variant || variant.stock <= 0) continue;
        const existing = this.db.prepare(
          "SELECT quantity FROM carts WHERE cart_key = ? AND product_id = ? AND variant_id = ?"
        ).get(cartKey, raw.productId, variant.id);
        const nextQty = Math.min(variant.stock, (existing?.quantity ?? 0) + qty);
        upsert.run(cartKey, raw.productId, variant.id, nextQty);
      }
      return this.getCartItems(cartKey);
    });
  }
  addCartItem(cartKey, productId, variantId, quantity) {
    return this.transaction(() => {
      const product = this.getProductById(productId);
      if (!product) {
        return { status: 404, error: "Product not found." };
      }
      const variant = variantId ? product.variants.find((v) => v.id === variantId) : product.variants[0];
      if (!variant) {
        return { status: 404, error: "Product variant not found." };
      }
      if (variant.stock <= 0) {
        return {
          status: 409,
          error: `${product.name} (${variant.label}) is out of stock.`
        };
      }
      const existing = this.db.prepare(
        "SELECT quantity FROM carts WHERE cart_key = ? AND product_id = ? AND variant_id = ?"
      ).get(cartKey, product.id, variant.id);
      const nextQty = Math.min(variant.stock, (existing?.quantity ?? 0) + quantity);
      this.db.prepare(
        `INSERT INTO carts (cart_key, product_id, variant_id, quantity, updated_at)
           VALUES (?, ?, ?, ?, datetime('now'))
           ON CONFLICT(cart_key, product_id, variant_id)
           DO UPDATE SET quantity = excluded.quantity, updated_at = datetime('now')`
      ).run(cartKey, product.id, variant.id, nextQty);
      return { status: 200, items: this.getCartItems(cartKey) };
    });
  }
  setCartItemQuantity(cartKey, productId, variantId, quantity) {
    return this.transaction(() => {
      if (quantity <= 0) {
        this.db.prepare(
          "DELETE FROM carts WHERE cart_key = ? AND product_id = ? AND variant_id = ?"
        ).run(cartKey, productId, variantId);
        return this.getCartItems(cartKey);
      }
      const variant = this.db.prepare("SELECT stock FROM product_variants WHERE product_id = ? AND id = ?").get(productId, variantId);
      if (!variant || variant.stock <= 0) {
        this.db.prepare(
          "DELETE FROM carts WHERE cart_key = ? AND product_id = ? AND variant_id = ?"
        ).run(cartKey, productId, variantId);
        return this.getCartItems(cartKey);
      }
      const clamped = Math.min(variant.stock, quantity);
      this.db.prepare(
        `INSERT INTO carts (cart_key, product_id, variant_id, quantity, updated_at)
           VALUES (?, ?, ?, ?, datetime('now'))
           ON CONFLICT(cart_key, product_id, variant_id)
           DO UPDATE SET quantity = excluded.quantity, updated_at = datetime('now')`
      ).run(cartKey, productId, variantId, clamped);
      return this.getCartItems(cartKey);
    });
  }
  removeCartItem(cartKey, productId, variantId) {
    this.db.prepare("DELETE FROM carts WHERE cart_key = ? AND product_id = ? AND variant_id = ?").run(cartKey, productId, variantId);
    return this.getCartItems(cartKey);
  }
  clearCart(cartKey) {
    this.db.prepare("DELETE FROM carts WHERE cart_key = ?").run(cartKey);
  }
  mergeGuestCartIntoUser(guestCartKey, userId) {
    const userKey = `user:${userId}`;
    return this.transaction(() => {
      const userItems = this.getCartItems(userKey);
      const guestItems = guestCartKey ? this.getCartItems(guestCartKey) : [];
      if (guestItems.length > 0) {
        this.replaceCartItems(userKey, [...userItems, ...guestItems]);
        if (guestCartKey) {
          this.clearCart(guestCartKey);
        }
      }
      return this.getCartItems(userKey);
    });
  }
  // -------------------- ORDERS --------------------
  hydrateOrders(orderRows) {
    if (orderRows.length === 0) return [];
    const placeholders = orderRows.map(() => "?").join(", ");
    const itemRows = this.db.prepare(
      `SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id ASC`
    ).all(...orderRows.map((o) => o.id));
    const itemsByOrder = /* @__PURE__ */ new Map();
    for (const row of itemRows) {
      const list = itemsByOrder.get(row.order_id) ?? [];
      list.push({
        productId: row.product_id,
        variantId: row.variant_id,
        name: row.name,
        variantLabel: row.variant_label,
        sku: row.sku,
        unitPrice: row.unit_price,
        quantity: row.quantity,
        ...row.image ? { image: row.image } : {},
        ...row.svg_variant === "desk-clock" ? { svgVariant: "desk-clock" } : {}
      });
      itemsByOrder.set(row.order_id, list);
    }
    return orderRows.map(
      (oRow) => mapOrderRow(oRow, itemsByOrder.get(oRow.id) ?? [])
    );
  }
  listOrdersForUser(userId, email) {
    const rows = this.db.prepare(
      `SELECT * FROM orders
         WHERE user_id = ? OR LOWER(customer_email) = LOWER(?)
         ORDER BY created_at DESC`
    ).all(userId, email);
    return this.hydrateOrders(rows);
  }
  getOrderById(orderId) {
    const row = this.db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
    if (!row) return null;
    return this.hydrateOrders([row])[0] ?? null;
  }
  placeOrder(input) {
    return this.transaction(() => {
      const sourceItems = input.requestedItems && input.requestedItems.length > 0 ? input.requestedItems : this.getCartItems(input.cartKey);
      if (sourceItems.length === 0) {
        return { status: 400, error: "Your bag is empty." };
      }
      const consolidated = /* @__PURE__ */ new Map();
      for (const item of sourceItems) {
        if (!item || typeof item.productId !== "string") {
          return { status: 400, error: "Invalid cart item payload." };
        }
        const qty = Math.floor(Number(item.quantity));
        if (!Number.isFinite(qty) || qty < 1) {
          return { status: 400, error: "Item quantities must be at least 1." };
        }
        const product = this.getProductById(item.productId);
        if (!product) {
          return {
            status: 404,
            error: `Product "${item.productId}" no longer exists.`
          };
        }
        const variant = (item.variantId ? product.variants.find((v) => v.id === item.variantId) : void 0) ?? product.variants[0];
        if (!variant) {
          return {
            status: 404,
            error: `Variant for "${product.name}" no longer exists.`
          };
        }
        const key = `${product.id}::${variant.id}`;
        const prev = consolidated.get(key);
        consolidated.set(key, {
          productId: product.id,
          variantId: variant.id,
          quantity: (prev?.quantity ?? 0) + qty
        });
      }
      const snapshots = [];
      for (const entry of consolidated.values()) {
        const product = this.getProductById(entry.productId);
        const variant = product.variants.find((v) => v.id === entry.variantId);
        if (variant.stock < entry.quantity) {
          return {
            status: 409,
            error: `Insufficient stock for ${product.name} (${variant.label}). Only ${variant.stock} available.`
          };
        }
        const unitPrice = Number((product.price + variant.priceDelta).toFixed(2));
        snapshots.push({
          productId: product.id,
          variantId: variant.id,
          name: product.name,
          variantLabel: variant.label,
          sku: product.sku,
          unitPrice,
          quantity: entry.quantity,
          ...product.image ? { image: product.image } : {},
          ...product.svgVariant ? { svgVariant: product.svgVariant } : {}
        });
      }
      const decrementStock = this.db.prepare(
        "UPDATE product_variants SET stock = stock - ? WHERE product_id = ? AND id = ? AND stock >= ?"
      );
      for (const entry of consolidated.values()) {
        const res = decrementStock.run(
          entry.quantity,
          entry.productId,
          entry.variantId,
          entry.quantity
        );
        if (res.changes !== 1) {
          return { status: 409, error: "Insufficient stock while placing order." };
        }
      }
      const subtotal = Number(
        snapshots.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0).toFixed(2)
      );
      const standardFee = subtotal >= input.pricing.freeShippingThreshold ? 0 : input.pricing.standardShippingFee;
      const shippingCost = input.deliveryMethod === "express" ? input.pricing.expressShippingFee : standardFee;
      const tax = Number((subtotal * input.pricing.taxRate).toFixed(2));
      const total = Number((subtotal + shippingCost + tax).toFixed(2));
      const orderCount = this.db.prepare("SELECT COUNT(*) AS count FROM orders").get().count;
      const makeId = (offset2) => {
        const suffix = crypto2.randomBytes(2).toString("hex").slice(0, 2).toUpperCase();
        return `SLV-${1042 + orderCount + offset2}${suffix}`;
      };
      let orderId = makeId(0);
      let offset = 1;
      while (this.db.prepare("SELECT 1 FROM orders WHERE id = ?").get(orderId)) {
        orderId = makeId(offset);
        offset += 1;
      }
      const createdAt = (/* @__PURE__ */ new Date()).toISOString();
      const status = "Confirmed \u2014 Preparing Shipment";
      this.db.prepare(
        `INSERT INTO orders (
            id, user_id, customer_email, created_at, status, subtotal,
            shipping_cost, tax, total, delivery_method, payment_method,
            payment_summary, shipping_address_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        orderId,
        input.userId,
        input.shippingAddress.email,
        createdAt,
        status,
        subtotal,
        shippingCost,
        tax,
        total,
        input.deliveryMethod,
        input.paymentMethod,
        input.paymentSummary,
        JSON.stringify(input.shippingAddress)
      );
      const insertItem = this.db.prepare(
        `INSERT INTO order_items (
          order_id, product_id, variant_id, name, variant_label, sku,
          unit_price, quantity, image, svg_variant
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of snapshots) {
        insertItem.run(
          orderId,
          item.productId,
          item.variantId,
          item.name,
          item.variantLabel,
          item.sku,
          item.unitPrice,
          item.quantity,
          item.image ?? null,
          item.svgVariant ?? null
        );
      }
      this.clearCart(input.cartKey);
      let updatedUser = null;
      if (input.userId) {
        const userRecord = input.saveAddressToProfile ? this.updateUserAddress(input.userId, input.shippingAddress) : this.findUserById(input.userId);
        updatedUser = userRecord ? toPublicUser(userRecord) : null;
      }
      const order = {
        id: orderId,
        userId: input.userId,
        customerEmail: input.shippingAddress.email,
        createdAt,
        status,
        items: snapshots,
        subtotal,
        shippingCost,
        tax,
        total,
        deliveryMethod: input.deliveryMethod,
        paymentMethod: input.paymentMethod,
        paymentSummary: input.paymentSummary,
        shippingAddress: input.shippingAddress
      };
      return { status: 201, order, user: updatedUser };
    });
  }
};
function toPublicUser(user) {
  const { passwordHash: _ignored, ...rest } = user;
  return rest;
}

// server/utils/cookies.ts
function parseCookies(cookieHeader) {
  if (!cookieHeader) return {};
  const result = {};
  for (const pair of cookieHeader.split(";")) {
    const idx = pair.indexOf("=");
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}
function serializeCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? "/"}`);
  if (options.httpOnly !== false) parts.push("HttpOnly");
  parts.push(`SameSite=${options.sameSite ?? "Lax"}`);
  if (options.secure) parts.push("Secure");
  if (typeof options.maxAgeSeconds === "number") {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`);
  }
  return parts.join("; ");
}

// server/middleware/auth.ts
var SESSION_COOKIE_NAME = "solvik_session";
var CART_COOKIE_NAME = "solvik_cart_id";
var GUEST_ORDERS_COOKIE_NAME = "solvik_guest_orders";
function createAuthMiddleware(store2, authSecret) {
  function attachUser(req, _res, next) {
    const cookies = parseCookies(req.headers.cookie);
    req.cookiesMap = cookies;
    req.authUser = null;
    let token = cookies[SESSION_COOKIE_NAME];
    const authHeader = req.headers.authorization;
    if (!token && typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      token = authHeader.slice(7).trim();
    }
    if (token) {
      const payload = verifySignedPayload(token, authSecret);
      if (payload?.userId) {
        const record = store2.findUserById(payload.userId);
        if (record) {
          req.authUser = toPublicUser(record);
        }
      }
    }
    next();
  }
  function requireAuth(req, res, next) {
    if (!req.authUser) {
      res.status(401).json({ error: "Authentication required. Please sign in." });
      return;
    }
    next();
  }
  function setSessionCookie(res, user, signFn) {
    const token = signFn({
      userId: user.id,
      email: user.email,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1e3
    });
    res.append(
      "Set-Cookie",
      serializeCookie(SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: "Lax",
        secure: process.env.NODE_ENV === "production",
        maxAgeSeconds: 7 * 24 * 60 * 60
      })
    );
  }
  function clearSessionCookie(res) {
    res.append(
      "Set-Cookie",
      serializeCookie(SESSION_COOKIE_NAME, "", {
        httpOnly: true,
        sameSite: "Lax",
        secure: process.env.NODE_ENV === "production",
        maxAgeSeconds: 0
      })
    );
  }
  return {
    attachUser,
    requireAuth,
    setSessionCookie,
    clearSessionCookie
  };
}

// server/routes/auth.ts
import { Router } from "express";

// server/utils/cartHelpers.ts
function getProductVariant(product, variantId) {
  if (variantId) {
    const found = product.variants.find((v) => v.id === variantId);
    if (found) return found;
  }
  return product.variants[0];
}
function getProductPrice(product, variantId) {
  const variant = getProductVariant(product, variantId);
  return Number((product.price + (variant?.priceDelta ?? 0)).toFixed(2));
}
function resolveCartResponse(items, products) {
  const resolvedItems = [];
  const validItems = [];
  for (const item of items) {
    const product = products.find((p) => p.id === item.productId);
    if (!product) continue;
    const variant = getProductVariant(product, item.variantId);
    if (!variant || variant.stock <= 0) continue;
    const quantity = Math.min(variant.stock, item.quantity);
    if (quantity <= 0) continue;
    const unitPrice = getProductPrice(product, variant.id);
    const lineTotal = Number((unitPrice * quantity).toFixed(2));
    validItems.push({
      productId: product.id,
      variantId: variant.id,
      quantity
    });
    resolvedItems.push({
      productId: product.id,
      variantId: variant.id,
      quantity,
      name: product.name,
      sku: product.sku,
      variantLabel: variant.label,
      swatchHex: variant.swatchHex,
      unitPrice,
      lineTotal,
      stock: variant.stock,
      image: product.image,
      svgVariant: product.svgVariant,
      category: product.category
    });
  }
  const subtotal = Number(
    resolvedItems.reduce((sum, entry) => sum + entry.lineTotal, 0).toFixed(2)
  );
  const itemCount = resolvedItems.reduce((sum, entry) => sum + entry.quantity, 0);
  const remainingForFreeShipping = Number(
    Math.max(0, FREE_SHIPPING_THRESHOLD - subtotal).toFixed(2)
  );
  return {
    items: validItems,
    resolvedItems,
    subtotal,
    itemCount,
    pricing: {
      freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
      standardShippingFee: STANDARD_SHIPPING_FEE,
      expressShippingFee: EXPRESS_SHIPPING_FEE,
      taxRate: TAX_RATE,
      remainingForFreeShipping
    }
  };
}
function resolveCartKey(req, res) {
  if (req.authUser) {
    return `user:${req.authUser.id}`;
  }
  let guestCartId = req.cookiesMap[CART_COOKIE_NAME];
  if (!guestCartId) {
    guestCartId = generateId("cart");
    if (res) {
      res.append(
        "Set-Cookie",
        serializeCookie(CART_COOKIE_NAME, guestCartId, {
          httpOnly: true,
          sameSite: "Lax",
          secure: process.env.NODE_ENV === "production",
          maxAgeSeconds: 30 * 24 * 60 * 60
        })
      );
    }
  }
  return `guest:${guestCartId}`;
}
function getGuestCartKey(req) {
  const guestId = req.cookiesMap[CART_COOKIE_NAME];
  return guestId ? `guest:${guestId}` : null;
}
function buildCartPayload(store2, items) {
  return resolveCartResponse(items, store2.listProducts());
}

// server/routes/auth.ts
var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function sanitizeAddress(raw) {
  if (!raw || typeof raw !== "object") {
    return { error: "Shipping address payload is required." };
  }
  const input = raw;
  const address = {
    fullName: typeof input.fullName === "string" ? input.fullName.trim() : "",
    email: typeof input.email === "string" ? input.email.trim().toLowerCase() : "",
    phone: typeof input.phone === "string" ? input.phone.trim() : "",
    street: typeof input.street === "string" ? input.street.trim() : "",
    city: typeof input.city === "string" ? input.city.trim() : "",
    postalCode: typeof input.postalCode === "string" ? input.postalCode.trim() : "",
    country: typeof input.country === "string" && input.country.trim() ? input.country.trim() : "United States"
  };
  if (address.email && !EMAIL_RE.test(address.email)) {
    return { error: "Please enter a valid email address." };
  }
  return { address };
}
function createAuthRouter(store2, authSecret, authHelpers) {
  const router = Router();
  const signSession = (payload) => signPayload(payload, authSecret);
  router.get("/me", (req, res) => {
    const authReq = req;
    res.json({ user: authReq.authUser });
  });
  router.post("/register", (req, res) => {
    const authReq = req;
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!name) {
      res.status(400).json({ error: "Please enter your full name." });
      return;
    }
    if (!email || !EMAIL_RE.test(email)) {
      res.status(400).json({ error: "Please enter a valid email address." });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: "Password must be at least 6 characters." });
      return;
    }
    const result = store2.transaction(() => {
      const existing = store2.findUserByEmail(email);
      if (existing) {
        return { conflict: true };
      }
      const newUser = store2.createUser({
        id: generateId("usr"),
        name,
        email,
        passwordHash: hashPassword(password),
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      const mergedItems = store2.mergeGuestCartIntoUser(getGuestCartKey(authReq), newUser.id);
      return {
        conflict: false,
        user: toPublicUser(newUser),
        cart: buildCartPayload(store2, mergedItems)
      };
    });
    if (result.conflict) {
      res.status(409).json({
        error: "An account with this email already exists. Please sign in instead."
      });
      return;
    }
    authHelpers.setSessionCookie(res, result.user, signSession);
    res.status(201).json({ user: result.user, cart: result.cart });
  });
  router.post("/login", (req, res) => {
    const authReq = req;
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!email || !EMAIL_RE.test(email)) {
      res.status(400).json({ error: "Please enter a valid email address." });
      return;
    }
    if (!password) {
      res.status(400).json({ error: "Please enter your password." });
      return;
    }
    const userRecord = store2.findUserByEmail(email);
    if (!userRecord || !verifyPassword(password, userRecord.passwordHash)) {
      res.status(401).json({
        error: "Invalid email or password. Please try again or create a new account."
      });
      return;
    }
    const mergedItems = store2.mergeGuestCartIntoUser(getGuestCartKey(authReq), userRecord.id);
    const user = toPublicUser(userRecord);
    authHelpers.setSessionCookie(res, user, signSession);
    res.json({
      user,
      cart: buildCartPayload(store2, mergedItems)
    });
  });
  router.post("/demo", (req, res) => {
    const authReq = req;
    const result = store2.transaction(() => {
      const demoRecord = store2.ensureDemoUser();
      const mergedItems = store2.mergeGuestCartIntoUser(getGuestCartKey(authReq), demoRecord.id);
      return {
        user: toPublicUser(demoRecord),
        cart: buildCartPayload(store2, mergedItems)
      };
    });
    authHelpers.setSessionCookie(res, result.user, signSession);
    res.json(result);
  });
  router.post("/logout", (_req, res) => {
    authHelpers.clearSessionCookie(res);
    res.json({ ok: true });
  });
  router.put("/me/address", authHelpers.requireAuth, (req, res) => {
    const authReq = req;
    const { address, error } = sanitizeAddress(req.body?.address ?? req.body);
    if (error || !address) {
      res.status(400).json({ error: error ?? "Invalid address." });
      return;
    }
    const updated = store2.updateUserAddress(authReq.authUser.id, address);
    if (!updated) {
      res.status(404).json({ error: "User account not found." });
      return;
    }
    res.json({ user: toPublicUser(updated) });
  });
  return router;
}

// server/routes/cart.ts
import { Router as Router2 } from "express";
function createCartRouter(store2) {
  const router = Router2();
  router.get("/", (req, res) => {
    const authReq = req;
    const key = resolveCartKey(authReq, res);
    const items = store2.getCartItems(key);
    res.json(buildCartPayload(store2, items));
  });
  router.put("/", (req, res) => {
    const authReq = req;
    const key = resolveCartKey(authReq, res);
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = store2.replaceCartItems(key, rawItems);
    res.json(buildCartPayload(store2, items));
  });
  router.post("/items", (req, res) => {
    const authReq = req;
    const key = resolveCartKey(authReq, res);
    const productId = typeof req.body?.productId === "string" ? req.body.productId : "";
    const variantId = typeof req.body?.variantId === "string" ? req.body.variantId : void 0;
    const quantity = Math.floor(Number(req.body?.quantity ?? 1));
    if (!productId) {
      res.status(400).json({ error: "productId is required." });
      return;
    }
    if (!Number.isFinite(quantity) || quantity < 1) {
      res.status(400).json({ error: "quantity must be at least 1." });
      return;
    }
    const result = store2.addCartItem(key, productId, variantId, quantity);
    if (result.status !== 200) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(buildCartPayload(store2, result.items));
  });
  router.patch("/items/:productId/:variantId", (req, res) => {
    const key = resolveCartKey(req, res);
    const { productId, variantId } = req.params;
    const quantity = Math.floor(Number(req.body?.quantity));
    if (!Number.isFinite(quantity)) {
      res.status(400).json({ error: "Valid numeric quantity is required." });
      return;
    }
    const items = store2.setCartItemQuantity(key, productId, variantId, quantity);
    res.json(buildCartPayload(store2, items));
  });
  router.delete("/items/:productId/:variantId", (req, res) => {
    const key = resolveCartKey(req, res);
    const { productId, variantId } = req.params;
    const items = store2.removeCartItem(key, productId, variantId);
    res.json(buildCartPayload(store2, items));
  });
  router.delete("/", (req, res) => {
    const authReq = req;
    const key = resolveCartKey(authReq, res);
    store2.clearCart(key);
    res.json(buildCartPayload(store2, []));
  });
  return router;
}

// server/routes/orders.ts
import { Router as Router3 } from "express";
var EMAIL_RE2 = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function getGuestOrderIds(req, authSecret) {
  const token = req.cookiesMap[GUEST_ORDERS_COOKIE_NAME];
  if (!token) return [];
  const payload = verifySignedPayload(token, authSecret);
  if (!payload || !Array.isArray(payload.orderIds)) return [];
  return payload.orderIds.filter((id) => typeof id === "string");
}
function createOrdersRouter(store2, authSecret, requireAuth) {
  const router = Router3();
  router.get("/", requireAuth, (req, res) => {
    const authReq = req;
    const user = authReq.authUser;
    const orders = store2.listOrdersForUser(user.id, user.email);
    res.json({ orders });
  });
  router.get("/:id", (req, res) => {
    const order = store2.getOrderById(req.params.id);
    if (!order) {
      res.status(404).json({ error: "Order not found." });
      return;
    }
    const isOwner = req.authUser && (order.userId === req.authUser.id || order.customerEmail.toLowerCase() === req.authUser.email.toLowerCase());
    const guestOrderIds = getGuestOrderIds(req, authSecret);
    const isGuestReceiptOwner = guestOrderIds.includes(order.id);
    if (!isOwner && !isGuestReceiptOwner) {
      res.status(403).json({ error: "You do not have access to this order receipt." });
      return;
    }
    res.json({ order });
  });
  router.post("/", (req, res) => {
    const authReq = req;
    const cartKey = resolveCartKey(authReq, res);
    const rawAddress = req.body?.shippingAddress;
    const deliveryMethod = req.body?.deliveryMethod;
    const paymentMethod = req.body?.paymentMethod;
    const saveAddressToProfile = Boolean(req.body?.saveAddressToProfile);
    const cardDetails = req.body?.card;
    if (!rawAddress || typeof rawAddress !== "object") {
      res.status(400).json({ error: "Shipping address is required." });
      return;
    }
    const shippingAddress = {
      fullName: typeof rawAddress.fullName === "string" ? rawAddress.fullName.trim() : "",
      email: typeof rawAddress.email === "string" ? rawAddress.email.trim().toLowerCase() : "",
      phone: typeof rawAddress.phone === "string" ? rawAddress.phone.trim() : "",
      street: typeof rawAddress.street === "string" ? rawAddress.street.trim() : "",
      city: typeof rawAddress.city === "string" ? rawAddress.city.trim() : "",
      postalCode: typeof rawAddress.postalCode === "string" ? rawAddress.postalCode.trim() : "",
      country: typeof rawAddress.country === "string" && rawAddress.country.trim() ? rawAddress.country.trim() : "United States"
    };
    if (!shippingAddress.fullName || !shippingAddress.email || !shippingAddress.phone || !shippingAddress.street || !shippingAddress.city || !shippingAddress.postalCode) {
      res.status(400).json({ error: "Please complete all required shipping and contact fields." });
      return;
    }
    if (!EMAIL_RE2.test(shippingAddress.email)) {
      res.status(400).json({ error: "Please enter a valid email address for order confirmation." });
      return;
    }
    if (deliveryMethod !== "standard" && deliveryMethod !== "express") {
      res.status(400).json({ error: "Invalid delivery method." });
      return;
    }
    if (paymentMethod !== "card" && paymentMethod !== "cod") {
      res.status(400).json({ error: "Invalid payment method." });
      return;
    }
    let paymentSummary = "Cash on Delivery (Pay upon arrival)";
    if (paymentMethod === "card") {
      const digits = (cardDetails?.cardNumber ?? "").replace(/\s/g, "");
      const expiry = (cardDetails?.cardExpiry ?? "").trim();
      const cvc = (cardDetails?.cardCvc ?? "").trim();
      const cardName = (cardDetails?.cardName ?? "").trim();
      if (!/^\d{13,16}$/.test(digits)) {
        res.status(400).json({ error: "Please enter a valid 13 to 16 digit card number." });
        return;
      }
      if (!/^\d{2}\/\d{2}$/.test(expiry)) {
        res.status(400).json({ error: "Please enter card expiration in MM/YY format." });
        return;
      }
      if (!/^\d{3,4}$/.test(cvc)) {
        res.status(400).json({ error: "Please enter a valid 3 or 4 digit security code." });
        return;
      }
      if (!cardName) {
        res.status(400).json({ error: "Please enter the name on the card." });
        return;
      }
      paymentSummary = `Card ending in ${digits.slice(-4)}`;
    }
    const requestedItems = Array.isArray(req.body?.items) ? req.body.items : null;
    const outcome = store2.placeOrder({
      cartKey,
      userId: authReq.authUser?.id ?? null,
      requestedItems,
      shippingAddress,
      deliveryMethod,
      paymentMethod,
      paymentSummary,
      saveAddressToProfile,
      pricing: {
        freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
        standardShippingFee: STANDARD_SHIPPING_FEE,
        expressShippingFee: EXPRESS_SHIPPING_FEE,
        taxRate: TAX_RATE
      }
    });
    if (outcome.status !== 201) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }
    if (!authReq.authUser) {
      const prevIds = getGuestOrderIds(authReq, authSecret);
      const nextIds = Array.from(/* @__PURE__ */ new Set([outcome.order.id, ...prevIds])).slice(0, 20);
      const signed = signPayload(
        {
          orderIds: nextIds,
          exp: Date.now() + 30 * 24 * 60 * 60 * 1e3
        },
        authSecret
      );
      res.append(
        "Set-Cookie",
        serializeCookie(GUEST_ORDERS_COOKIE_NAME, signed, {
          httpOnly: true,
          sameSite: "Lax",
          secure: process.env.NODE_ENV === "production",
          maxAgeSeconds: 30 * 24 * 60 * 60
        })
      );
    }
    res.status(201).json({
      order: outcome.order,
      user: outcome.user,
      cart: buildCartPayload(store2, [])
    });
  });
  return router;
}

// server/routes/products.ts
import { Router as Router4 } from "express";
function createProductsRouter(store2) {
  const router = Router4();
  router.get("/", (req, res) => {
    const category = typeof req.query.category === "string" ? req.query.category.trim() : "All";
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const sort = typeof req.query.sort === "string" ? req.query.sort.trim() : "featured";
    const products = store2.listProducts({ category, q, sort });
    res.json({
      products,
      pricing: {
        freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
        standardShippingFee: STANDARD_SHIPPING_FEE,
        expressShippingFee: EXPRESS_SHIPPING_FEE,
        taxRate: TAX_RATE
      }
    });
  });
  router.get("/:id", (req, res) => {
    const product = store2.getProductById(req.params.id);
    if (!product) {
      res.status(404).json({ error: "Product not found." });
      return;
    }
    res.json({ product });
  });
  return router;
}

// server/app.ts
function createApp(options = {}) {
  const app2 = express();
  const store2 = new StoreRepository(options.dataFile);
  const authSecret = options.authSecret ?? process.env.AUTH_SECRET ?? crypto3.createHash("sha256").update(process.cwd()).digest("hex");
  app2.disable("x-powered-by");
  app2.use(express.json({ limit: "1mb" }));
  const auth = createAuthMiddleware(store2, authSecret);
  app2.use(auth.attachUser);
  app2.get("/api/health", (_req, res) => {
    const counts = store2.getCounts();
    res.json({
      status: "ok",
      database: "sqlite",
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      counts
    });
  });
  app2.use("/api/products", createProductsRouter(store2));
  app2.use("/api/auth", createAuthRouter(store2, authSecret, auth));
  app2.use("/api/cart", createCartRouter(store2));
  app2.use("/api/orders", createOrdersRouter(store2, authSecret, auth.requireAuth));
  app2.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });
  const distDir = path2.resolve(process.cwd(), "dist");
  const distIndex = path2.join(distDir, "index.html");
  const isBundledServer2 = process.argv[1]?.endsWith("server.js") ?? false;
  const shouldServeStatic = options.serveStatic ?? ((process.env.NODE_ENV === "production" || isBundledServer2) && fs2.existsSync(distIndex));
  if (shouldServeStatic && fs2.existsSync(distIndex)) {
    app2.use(express.static(distDir));
    app2.get("*", (_req, res) => {
      res.sendFile(distIndex);
    });
  }
  app2.use((err, _req, res, _next) => {
    if (err instanceof SyntaxError && "body" in err) {
      res.status(400).json({ error: "Malformed JSON request body." });
      return;
    }
    console.error("[server error]", err);
    res.status(500).json({ error: "Internal server error." });
  });
  return { app: app2, store: store2 };
}

// server/index.ts
var isBundledServer = process.argv[1]?.endsWith("server.js") ?? false;
var isProduction = process.env.NODE_ENV === "production" || isBundledServer;
var port = Number(process.env.PORT ?? (isProduction ? 3e3 : 3001));
var { app, store } = createApp();
var server = app.listen(port, "0.0.0.0", () => {
  console.log(`Express backend listening on http://localhost:${port}`);
  console.log(`SQLite database active at ${store.filePath}`);
});
function shutdown() {
  server.close(() => {
    store.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
