require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cookieSession = require("cookie-session");
const bcrypt = require("bcryptjs");
const Razorpay = require("razorpay");
const crypto = require("crypto");
const Database = require("better-sqlite3");
const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const APP_NAME = process.env.APP_NAME || "ResumeCraft";
const dbDir = path.join(__dirname, "data");
fs.mkdirSync(dbDir, {recursive:true});
const db = new Database(path.join(dbDir, "resumecraft.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'user',
 status TEXT NOT NULL DEFAULT 'active',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS templates(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 slug TEXT NOT NULL UNIQUE,
 description TEXT DEFAULT '',
 css TEXT DEFAULT '',
 active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS resumes(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL,
 template_id INTEGER,
 title TEXT NOT NULL DEFAULT 'My Resume',
 data_json TEXT NOT NULL DEFAULT '{}',
 status TEXT NOT NULL DEFAULT 'draft',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
 FOREIGN KEY(template_id) REFERENCES templates(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS payments(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL,
 resume_id INTEGER,
 razorpay_order_id TEXT UNIQUE,
 razorpay_payment_id TEXT UNIQUE,
 amount_paise INTEGER NOT NULL,
 currency TEXT NOT NULL DEFAULT 'INR',
 status TEXT NOT NULL DEFAULT 'created',
 signature TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 paid_at TEXT,
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
 FOREIGN KEY(resume_id) REFERENCES resumes(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS settings(
 key TEXT PRIMARY KEY,
 value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_logs(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER,
 action TEXT NOT NULL,
 details TEXT DEFAULT '',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);

const defaultTemplates = [
 ["Professional","professional","Clean corporate ATS-friendly template",""],
 ["Modern","modern","Bold modern two-column design",""],
 ["Minimal","minimal","Simple elegant resume",""],
 ["Creative","creative","Distinctive creative layout",""]
];
for(const t of defaultTemplates){
  db.prepare(`INSERT OR IGNORE INTO templates(name,slug,description,css) VALUES(?,?,?,?)`).run(...t);
}
db.prepare(`INSERT OR IGNORE INTO settings(key,value) VALUES('resume_price_paise',?)`).run(process.env.RESUME_PRICE_PAISE || "9900");

if(!db.prepare("SELECT id FROM users WHERE email=?").get(process.env.ADMIN_EMAIL || "admin@example.com")){
  const email=process.env.ADMIN_EMAIL || "admin@example.com";
  const pass=process.env.ADMIN_PASSWORD || "ChangeThisImmediately123!";
  const hash=bcrypt.hashSync(pass,12);
  db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'admin')").run("Administrator",email,hash);
  console.log("Admin created:", email);
}

app.use(helmet({contentSecurityPolicy:false}));
app.use(express.json({limit:"1mb"}));
app.use(express.urlencoded({extended:true,limit:"1mb"}));
app.use(cookieSession({
  name:"resumecraft_session",
  keys:[process.env.SESSION_SECRET || "CHANGE-ME-IN-PRODUCTION"],
  httpOnly:true,
  sameSite:"lax",
  secure:process.env.NODE_ENV==="production",
  maxAge:1000*60*60*24*7
}));
app.use(express.static(path.join(__dirname,"public")));

const authLimiter=rateLimit({windowMs:15*60*1000,max:30,standardHeaders:true,legacyHeaders:false});
const apiLimiter=rateLimit({windowMs:15*60*1000,max:300,standardHeaders:true,legacyHeaders:false});
app.use("/api",apiLimiter);

function audit(userId,action,details=""){db.prepare("INSERT INTO audit_logs(user_id,action,details) VALUES(?,?,?)").run(userId||null,action,details);}
function user(req){return req.session?.user||null;}
function requireAuth(req,res,next){if(!user(req)) return res.status(401).json({error:"Authentication required"});next();}
function requireAdmin(req,res,next){if(!user(req)||user(req).role!=="admin") return res.status(403).json({error:"Admin access required"});next();}
function setting(key,fallback){return db.prepare("SELECT value FROM settings WHERE key=?").get(key)?.value ?? fallback;}
function publicUser(u){return {id:u.id,name:u.name,email:u.email,role:u.role,status:u.status};}
function validEmail(email){return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email||"");}
function getResumeOwned(req,id){return db.prepare("SELECT * FROM resumes WHERE id=? AND user_id=?").get(Number(id),user(req).id);}
function parseResume(r){return {...r,data:r.data_json?JSON.parse(r.data_json):{}};}

app.get("/api/config",(req,res)=>res.json({appName:APP_NAME,currency:process.env.CURRENCY||"INR",pricePaise:Number(setting("resume_price_paise","9900"))}));
app.get("/api/me",(req,res)=>res.json({user:user(req)?publicUser(user(req)):null}));

app.post("/api/auth/register",authLimiter,async(req,res)=>{
  const {name,email,password}=req.body;
  if(!name||name.length<2||!validEmail(email)||!password||password.length<8) return res.status(400).json({error:"Enter a valid name, email and password of at least 8 characters."});
  try{
    const hash=await bcrypt.hash(password,12);
    const info=db.prepare("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)").run(name.trim(),email.toLowerCase().trim(),hash);
    const u=db.prepare("SELECT * FROM users WHERE id=?").get(info.lastInsertRowid);
    req.session.user=publicUser(u); audit(u.id,"register");
    res.json({user:publicUser(u)});
  }catch(e){res.status(409).json({error:"Email is already registered."});}
});
app.post("/api/auth/login",authLimiter,async(req,res)=>{
  const email=(req.body.email||"").toLowerCase().trim(), password=req.body.password||"";
  const u=db.prepare("SELECT * FROM users WHERE email=?").get(email);
  if(!u||u.status!=="active"||!(await bcrypt.compare(password,u.password_hash))) return res.status(401).json({error:"Invalid email or password."});
  req.session.user=publicUser(u); audit(u.id,"login"); res.json({user:publicUser(u)});
});
app.post("/api/auth/logout",(req,res)=>{const id=user(req)?.id;req.session=null;if(id)audit(id,"logout");res.json({ok:true})});

app.get("/api/templates",(req,res)=>res.json(db.prepare("SELECT id,name,slug,description,active FROM templates WHERE active=1 ORDER BY id").all()));
app.get("/api/resumes",requireAuth,(req,res)=>res.json(db.prepare("SELECT r.*,t.name template_name FROM resumes r LEFT JOIN templates t ON t.id=r.template_id WHERE r.user_id=? ORDER BY r.updated_at DESC").all(user(req).id).map(parseResume)));
app.post("/api/resumes",requireAuth,(req,res)=>{
  const {title="My Resume",templateId,data={}}=req.body;
  const info=db.prepare("INSERT INTO resumes(user_id,template_id,title,data_json) VALUES(?,?,?,?)").run(user(req).id,templateId||null,String(title).slice(0,120),JSON.stringify(data));
  res.json(parseResume(db.prepare("SELECT * FROM resumes WHERE id=?").get(info.lastInsertRowid)));
});
app.get("/api/resumes/:id",requireAuth,(req,res)=>{
  const r=getResumeOwned(req,req.params.id);if(!r)return res.status(404).json({error:"Resume not found"});res.json(parseResume(r));
});
app.put("/api/resumes/:id",requireAuth,(req,res)=>{
  const r=getResumeOwned(req,req.params.id);if(!r)return res.status(404).json({error:"Resume not found"});
  const title=String(req.body.title||r.title).slice(0,120), data=req.body.data||{};
  db.prepare("UPDATE resumes SET title=?,data_json=?,template_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(title,JSON.stringify(data),req.body.templateId||r.template_id,r.id);
  res.json(parseResume(db.prepare("SELECT * FROM resumes WHERE id=?").get(r.id)));
});
app.delete("/api/resumes/:id",requireAuth,(req,res)=>{
  const r=getResumeOwned(req,req.params.id);if(!r)return res.status(404).json({error:"Resume not found"});
  db.prepare("DELETE FROM resumes WHERE id=?").run(r.id);res.json({ok:true});
});

function razorpay(){
  if(!process.env.RAZORPAY_KEY_ID||!process.env.RAZORPAY_KEY_SECRET) throw new Error("Razorpay is not configured");
  return new Razorpay({key_id:process.env.RAZORPAY_KEY_ID,key_secret:process.env.RAZORPAY_KEY_SECRET});
}
app.post("/api/payments/create-order",requireAuth,async(req,res)=>{
  try{
    const resume=getResumeOwned(req,req.body.resumeId);if(!resume)return res.status(404).json({error:"Resume not found"});
    const amount=Number(setting("resume_price_paise","9900"));
    const rp=razorpay();
    const order=await rp.orders.create({amount,currency:process.env.CURRENCY||"INR",receipt:`resume_${resume.id}_${Date.now()}`,notes:{resume_id:String(resume.id),user_id:String(user(req).id)},payment_capture:1});
    db.prepare("INSERT INTO payments(user_id,resume_id,razorpay_order_id,amount_paise,currency,status) VALUES(?,?,?,?,?,'created')").run(user(req).id,resume.id,order.id,amount,process.env.CURRENCY||"INR");
    res.json({keyId:process.env.RAZORPAY_KEY_ID,orderId:order.id,amount,currency:process.env.CURRENCY||"INR"});
  }catch(e){console.error(e);res.status(500).json({error:"Unable to create payment order"});}
});
app.post("/api/payments/verify",requireAuth,(req,res)=>{
  const {razorpay_order_id,razorpay_payment_id,razorpay_signature}=req.body;
  const p=db.prepare("SELECT * FROM payments WHERE razorpay_order_id=? AND user_id=?").get(razorpay_order_id,user(req).id);
  if(!p)return res.status(404).json({error:"Payment order not found"});
  const expected=crypto.createHmac("sha256",process.env.RAZORPAY_KEY_SECRET||"").update(`${p.razorpay_order_id}|${razorpay_payment_id}`).digest("hex");
  const a=Buffer.from(expected), b=Buffer.from(razorpay_signature||"");
  if(a.length!==b.length||!crypto.timingSafeEqual(a,b)) return res.status(400).json({error:"Payment verification failed"});
  db.prepare("UPDATE payments SET razorpay_payment_id=?,signature=?,status='paid',paid_at=CURRENT_TIMESTAMP WHERE id=?").run(razorpay_payment_id,razorpay_signature,p.id);
  audit(user(req).id,"payment_verified",`payment=${razorpay_payment_id}`);
  res.json({ok:true});
});
app.post("/api/payments/webhook",(req,res)=>{
  const signature=req.headers["x-razorpay-signature"];
  const raw=JSON.stringify(req.body);
  const secret=process.env.RAZORPAY_WEBHOOK_SECRET||"";
  if(secret){
    const expected=crypto.createHmac("sha256",secret).update(raw).digest("hex");
    if(!signature||signature!==expected)return res.status(400).send("invalid signature");
  }
  const event=req.body.event;
  const p=req.body.payload?.payment?.entity;
  if(p?.order_id){
    const status=event==="payment.captured"||event==="order.paid"?"paid":event==="payment.failed"?"failed":null;
    if(status)db.prepare("UPDATE payments SET status=?,razorpay_payment_id=COALESCE(razorpay_payment_id,?) WHERE razorpay_order_id=?").run(status,p.id,p.order_id);
  }
  res.send("ok");
});

app.get("/api/download/:id",requireAuth,(req,res)=>{
  const r=getResumeOwned(req,req.params.id);if(!r)return res.status(404).send("Resume not found");
  const paid=db.prepare("SELECT id FROM payments WHERE resume_id=? AND user_id=? AND status='paid' LIMIT 1").get(r.id,user(req).id);
  if(!paid)return res.status(402).send("Payment required");
  const d=parseResume(r).data||{};
  const doc=new PDFDocument({size:"A4",margin:45});
  res.setHeader("Content-Type","application/pdf");
  res.setHeader("Content-Disposition",`attachment; filename="${(r.title||"resume").replace(/[^a-z0-9_-]/gi,"_")}.pdf"`);
  doc.pipe(res);
  const blue="#3157d5";
  doc.fontSize(25).fillColor("#172033").text(d.name||"YOUR NAME");
  doc.fontSize(11).fillColor(blue).text(d.role||"PROFESSIONAL");
  doc.fontSize(9).fillColor("#667085").text([d.email,d.phone,d.location].filter(Boolean).join(" • "));
  doc.moveDown().strokeColor(blue).lineWidth(1.5).moveTo(45,doc.y).lineTo(550,doc.y).stroke();
  function section(title,text){if(!text)return;doc.moveDown(.8).fontSize(10).fillColor("#172033").text(title.toUpperCase(),{bold:true});doc.moveDown(.25).fontSize(9).fillColor("#475467").text(text,{lineGap:3});}
  section("Profile",d.summary);section("Experience",d.experience);section("Education",d.education);section("Skills",d.skills);
  doc.end();
});

app.get("/api/admin/stats",requireAdmin,(req,res)=>{
  const count=q=>db.prepare(q).get().n;
  res.json({users:count("SELECT COUNT(*) n FROM users WHERE role='user'"),resumes:count("SELECT COUNT(*) n FROM resumes"),payments:count("SELECT COUNT(*) n FROM payments WHERE status='paid'"),revenue:db.prepare("SELECT COALESCE(SUM(amount_paise),0) n FROM payments WHERE status='paid'").get().n});
});
app.get("/api/admin/users",requireAdmin,(req,res)=>res.json(db.prepare("SELECT id,name,email,role,status,created_at FROM users ORDER BY id DESC").all()));
app.put("/api/admin/users/:id",requireAdmin,(req,res)=>{db.prepare("UPDATE users SET name=?,status=?,role=? WHERE id=?").run(String(req.body.name||"").slice(0,100),req.body.status==="blocked"?"blocked":"active",req.body.role==="admin"?"admin":"user",Number(req.params.id));res.json({ok:true});});
app.get("/api/admin/resumes",requireAdmin,(req,res)=>res.json(db.prepare("SELECT r.id,r.title,r.status,r.created_at,r.updated_at,u.name user_name,u.email,t.name template_name FROM resumes r JOIN users u ON u.id=r.user_id LEFT JOIN templates t ON t.id=r.template_id ORDER BY r.id DESC").all()));
app.get("/api/admin/payments",requireAdmin,(req,res)=>res.json(db.prepare("SELECT p.*,u.name user_name,u.email,r.title resume_title FROM payments p JOIN users u ON u.id=p.user_id LEFT JOIN resumes r ON r.id=p.resume_id ORDER BY p.id DESC").all()));
app.get("/api/admin/templates",requireAdmin,(req,res)=>res.json(db.prepare("SELECT * FROM templates ORDER BY id").all()));
app.post("/api/admin/templates",requireAdmin,(req,res)=>{
  const {name,slug,description,css=""}=req.body;
  try{const info=db.prepare("INSERT INTO templates(name,slug,description,css) VALUES(?,?,?,?)").run(name,slug,description,css);res.json(db.prepare("SELECT * FROM templates WHERE id=?").get(info.lastInsertRowid));}catch(e){res.status(409).json({error:"Template slug already exists"});}
});
app.put("/api/admin/templates/:id",requireAdmin,(req,res)=>{
  db.prepare("UPDATE templates SET name=?,description=?,css=?,active=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(req.body.name,req.body.description||"",req.body.css||"",req.body.active?1:0,Number(req.params.id));res.json({ok:true});
});
app.delete("/api/admin/templates/:id",requireAdmin,(req,res)=>{db.prepare("UPDATE templates SET active=0 WHERE id=?").run(Number(req.params.id));res.json({ok:true})});
app.get("/api/admin/settings",requireAdmin,(req,res)=>res.json({resumePricePaise:Number(setting("resume_price_paise","9900"))}));
app.put("/api/admin/settings",requireAdmin,(req,res)=>{
  const p=Math.max(0,Math.round(Number(req.body.resumePrice)*100));
  if(!Number.isFinite(p))return res.status(400).json({error:"Invalid price"});
  db.prepare("INSERT INTO settings(key,value) VALUES('resume_price_paise',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(p));
  audit(user(req).id,"price_updated",`paise=${p}`);res.json({resumePrice:p/100});
});
app.get("/api/admin/audit",requireAdmin,(req,res)=>res.json(db.prepare("SELECT a.*,u.email FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200").all()));

app.get("/login",(req,res)=>res.sendFile(path.join(__dirname,"public","login.html")));
app.get("/register",(req,res)=>res.sendFile(path.join(__dirname,"public","register.html")));
app.get("/builder",(req,res)=>res.sendFile(path.join(__dirname,"public","builder.html")));
app.get("/admin",(req,res)=>res.sendFile(path.join(__dirname,"public","admin.html")));

app.listen(PORT,()=>console.log(`${APP_NAME} running at http://localhost:${PORT}`));