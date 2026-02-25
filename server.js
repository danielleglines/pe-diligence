const express = require('express');
const session = require('express-session');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const mammoth = require('mammoth');
const XLSX = require('xlsx');
const OpenAI = require('openai');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// OpenAI setup
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

// Multer setup for file uploads
const storage = multer.memoryStorage();
const upload = multer({ 
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.txt', '.csv'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type'));
    }
  }
});

// Middleware
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(express.json({ limit: '50mb' }));
app.use(session({
  secret: 'pe-diligence-secret-key-2024',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false }
}));

// Auth
const VALID_USER = 'SO';
const VALID_PASS = 'SO';

function requireAuth(req, res, next) {
  if (req.session.authenticated) {
    next();
  } else {
    res.redirect('/login');
  }
}

// Store deals in memory (in production, use a database)
const deals = new Map();

// DD Framework
const DD_FRAMEWORK = {
  businessQuality: {
    name: 'Business Quality',
    weight: 25,
    criteria: [
      'Market position and competitive moat',
      'Customer concentration risk',
      'Supplier dependencies',
      'Barriers to entry',
      'Brand strength and reputation',
      'Product/service differentiation'
    ]
  },
  financialHealth: {
    name: 'Financial Health',
    weight: 25,
    criteria: [
      'Revenue quality and sustainability',
      'Gross margin trends',
      'EBITDA margin and consistency',
      'Working capital efficiency',
      'Debt levels and coverage ratios',
      'Cash flow generation',
      'Revenue recognition practices'
    ]
  },
  management: {
    name: 'Management & Team',
    weight: 20,
    criteria: [
      'Management track record',
      'Incentive alignment',
      'Depth of leadership team',
      'Key person dependencies',
      'Culture and employee retention',
      'Board composition and governance'
    ]
  },
  growthPotential: {
    name: 'Growth Potential',
    weight: 15,
    criteria: [
      'Total addressable market (TAM)',
      'Market growth rate',
      'Expansion opportunities',
      'Scalability of operations',
      'New product/service pipeline',
      'Geographic expansion potential'
    ]
  },
  riskFactors: {
    name: 'Risk Factors',
    weight: 15,
    criteria: [
      'Customer churn and retention',
      'Regulatory and compliance risks',
      'Technology and obsolescence risk',
      'Litigation and legal exposure',
      'Environmental and ESG factors',
      'Macroeconomic sensitivity'
    ]
  }
};

// Extract text from files
async function extractText(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  
  try {
    if (ext === '.pdf') {
      const data = await pdfParse(file.buffer);
      return data.text;
    } else if (ext === '.docx' || ext === '.doc') {
      const result = await mammoth.extractRawText({ buffer: file.buffer });
      return result.value;
    } else if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') {
      const workbook = XLSX.read(file.buffer, { type: 'buffer' });
      let text = '';
      workbook.SheetNames.forEach(sheetName => {
        const sheet = workbook.Sheets[sheetName];
        text += `\n--- Sheet: ${sheetName} ---\n`;
        text += XLSX.utils.sheet_to_txt(sheet);
      });
      return text;
    } else if (ext === '.txt') {
      return file.buffer.toString('utf-8');
    }
  } catch (err) {
    console.error('Error extracting text:', err);
    return `[Error extracting content from ${file.originalname}]`;
  }
  return '';
}

// AI Analysis functions
async function analyzeWithAI(prompt, context) {
  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o',
      messages: [
        {
          role: 'system',
          content: `You are a senior Partner at a top-tier middle-market private equity firm (think Nautic Partners, Wind Point Partners, GTCR). You've evaluated 1,000+ deals over 25 years and have a 3x+ track record.

Your approach:
- SKEPTICAL BY DEFAULT. Management teams always oversell. Your job is to find the truth.
- Every deal looks good on paper. Your job is to find what kills it.
- Focus on: revenue quality, customer concentration, management gaps, competitive threats, margin sustainability
- You've seen companies blow up post-close. You know the warning signs.
- Ask the uncomfortable questions management doesn't want to answer.
- Think about what could go wrong in a recession, with a key customer loss, or if the founder leaves.
- Consider: Can we actually create value here? What's the 100-day plan? What levers can we pull?
- Be direct. No corporate fluff. Partners don't have time for padding.

When information is missing, don't assume the best — flag it as a risk and specify exactly what you need to see.`
        },
        {
          role: 'user',
          content: `${prompt}\n\nContext/Data:\n${context}`
        }
      ],
      temperature: 0.7,
      max_tokens: 4000
    });
    return response.choices[0].message.content;
  } catch (err) {
    console.error('OpenAI error:', err);
    return `Error analyzing: ${err.message}`;
  }
}

async function generateChecklist(dealData) {
  const prompt = `Generate a rigorous due diligence checklist for this deal. Think like a PE partner who's been burned before.

For each item, mark status and be SPECIFIC:
- ✅ VERIFIED — only if you have clear evidence in the data
- ⚠️ YELLOW FLAG — concerns or needs deeper dive
- ❌ RED FLAG — potential deal-killer, explain why
- ⬜ MISSING — critical info not provided (be specific about what you need)

REQUIRED SECTIONS:

**1. REVENUE QUALITY**
- Customer concentration (top 10 customers as % of revenue)
- Revenue by type (recurring vs. one-time vs. project)
- Contract terms and renewal rates
- Pricing power evidence
- Channel dependencies

**2. FINANCIAL INTEGRITY**
- EBITDA adjustments — are they real or fantasy?
- Working capital normalization
- CapEx requirements (maintenance vs. growth)
- Off-balance sheet items
- Quality of earnings concerns

**3. CUSTOMER & MARKET**
- Why do customers buy? Evidence of switching costs
- Customer churn and cohort analysis
- Competitive positioning — who's the real threat?
- Market size claims — are they credible?

**4. OPERATIONAL**
- Key person dependencies
- Systems and infrastructure gaps
- Capacity constraints
- Supply chain risks
- IT/cybersecurity exposure

**5. MANAGEMENT & ORG**
- Management track record (verify claims)
- Org chart gaps
- Incentive alignment
- Culture red flags
- Bench strength below C-suite

**6. LEGAL & COMPLIANCE**
- Litigation exposure
- Regulatory risks
- IP ownership clarity
- Employment issues
- Environmental liabilities

For EVERY item: What specifically do you need to verify this? What could go wrong?`;

  return analyzeWithAI(prompt, dealData);
}

async function generateRiskFlags(dealData) {
  const prompt = `You're preparing for a management meeting. Your job: find the holes in this story before we wire $50M+.

**SECTION 1: DEAL KILLERS**
What could make us walk away? Be specific. For each:
- The risk
- Why it matters (quantify impact if possible)
- What evidence would confirm or eliminate this concern

**SECTION 2: VALUE CREATION RISKS**
We need to 2-3x our money. What could prevent that?
- Revenue growth assumptions that might not hold
- Margin expansion barriers
- Add-on acquisition risks
- Operational improvement blockers

**SECTION 3: DOWNSIDE SCENARIOS**
Model the pain:
- What happens if top customer leaves?
- Recession impact on this business
- Key employee departure scenarios
- Competitive response to our growth initiatives

**SECTION 4: MANAGEMENT QUESTIONS**
List 15-20 specific, pointed questions for the management meeting. These should be:
- Questions they won't want to answer
- Questions that reveal if they really know their business
- Questions that test their assumptions
- Questions about specific data points that seem off

Format: Number each question. Add context on why you're asking and what answer would concern you.

**SECTION 5: REFERENCE CALL QUESTIONS**
What should we ask customers, former employees, competitors, and suppliers?
- 5 questions for customer references
- 5 questions for former employee references  
- 3 questions for competitor calls
- 3 questions for supplier calls

**SECTION 6: MISSING INFORMATION**
What do we absolutely need before IC? Prioritize as:
- 🔴 Must have before LOI
- 🟡 Must have before close
- 🟢 Nice to have`;

  return analyzeWithAI(prompt, dealData);
}

async function generateMemo(dealData, companyName) {
  const prompt = `Draft an Investment Committee memo for ${companyName || 'this company'}. This is for internal IC discussion — be direct, flag concerns, don't oversell.

**DEAL SNAPSHOT** (one line each)
- Company:
- Sector:
- Revenue/EBITDA:
- Deal Type:
- Proposed Valuation:
- Sponsor/Seller:

**INVESTMENT THESIS** (3 bullets max)
Why should we own this? What's the angle?

**THE OPPORTUNITY**
- What does the company actually do? (Plain English)
- Why does it win? Evidence of competitive advantage
- Market position and trends

**VALUE CREATION PLAN**
How do we make money? Be specific:
1. Revenue growth levers (organic + M&A)
2. Margin improvement opportunities
3. Multiple expansion thesis
4. Timeline and confidence level for each

**KEY RISKS & MITIGANTS**
Top 5 risks. For each:
- The risk (specific, not generic)
- Probability and impact
- Proposed mitigant
- Residual risk we're accepting

**FINANCIAL OVERVIEW**
- Historical performance (revenue, EBITDA, margins)
- Quality of earnings issues
- Working capital and CapEx dynamics
- Debt capacity and coverage

**MANAGEMENT ASSESSMENT**
- CEO: Strengths, gaps, keep/replace view
- CFO: Strengths, gaps, keep/replace view
- Key gaps in the org
- Retention/incentive plan needed

**VALUATION & RETURNS**
- Proposed entry multiple
- Comparable transactions
- Base case returns (IRR, MOIC)
- Downside case (what gets us to 1x?)

**DD STATUS & OPEN ITEMS**
What's done, what's pending, what could change our view?

**RECOMMENDATION**
- Proceed / Proceed with conditions / Pass
- Key conditions if proceeding
- What would make you walk away?`;

  return analyzeWithAI(prompt, dealData);
}

async function generateScore(dealData) {
  const prompt = `Score this deal like a PE IC would. Be tough — a 7 is a good score, 9+ is rare.

**SCORING RUBRIC:**
- 9-10: Exceptional, top decile opportunity
- 7-8: Solid deal, would compete for it
- 5-6: Average, need significant discount or value creation angle
- 3-4: Below average, likely pass unless distressed price
- 1-2: Hard pass, fundamental issues

**SCORE EACH DIMENSION:**

**1. BUSINESS QUALITY (25% weight)**
Score 1-10 and justify:
- Competitive moat durability
- Customer concentration risk
- Pricing power evidence
- Barriers to entry
What would move this score up or down?

**2. REVENUE & EARNINGS QUALITY (25% weight)**
Score 1-10 and justify:
- Recurring vs. project revenue mix
- Margin sustainability
- EBITDA adjustments credibility
- Cash conversion
What's the risk to forward earnings?

**3. MANAGEMENT & ORGANIZATION (20% weight)**
Score 1-10 and justify:
- Leadership track record (verified, not claimed)
- Org depth below C-suite
- Gaps that need immediate hires
- Culture and retention signals
Would you back this team with $50M?

**4. GROWTH & VALUE CREATION (15% weight)**
Score 1-10 and justify:
- Organic growth credibility
- M&A runway
- Operational improvement potential
- Exit multiple expansion thesis
Is the value creation plan realistic?

**5. RISK PROFILE (15% weight)**
Score 1-10 (higher = lower risk) and justify:
- Customer concentration
- Regulatory/legal exposure
- Key person risk
- Cyclicality
- Technology disruption risk
What's the downside scenario?

---

**OVERALL SCORECARD**

| Dimension | Score | Weight | Weighted |
|-----------|-------|--------|----------|
| Business Quality | X | 25% | X |
| Revenue Quality | X | 25% | X |
| Management | X | 20% | X |
| Growth/Value Creation | X | 15% | X |
| Risk Profile | X | 15% | X |
| **TOTAL** | | | **X.X** |

**VERDICT:**
- 8.0+: Strong Pursue
- 7.0-7.9: Pursue
- 6.0-6.9: Selective Pursue (need edge on price or value creation)
- 5.0-5.9: Likely Pass
- <5.0: Hard Pass

**FINAL TAKE:**
One paragraph: Would you put your own money in? What's the bull case? What keeps you up at night?`;

  return analyzeWithAI(prompt, dealData);
}

// Routes
app.get('/login', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Login - PE Diligence</title>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { 
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .login-box {
          background: white;
          padding: 40px;
          border-radius: 16px;
          box-shadow: 0 20px 60px rgba(0,0,0,0.3);
          width: 100%;
          max-width: 400px;
        }
        h1 { text-align: center; margin-bottom: 10px; color: #1a1a2e; font-size: 28px; }
        .subtitle { text-align: center; color: #666; margin-bottom: 30px; }
        .form-group { margin-bottom: 20px; }
        label { display: block; margin-bottom: 8px; font-weight: 600; color: #333; }
        input[type="text"], input[type="password"] {
          width: 100%;
          padding: 14px 16px;
          border: 2px solid #e0e0e0;
          border-radius: 8px;
          font-size: 16px;
          transition: border-color 0.3s;
        }
        input:focus { outline: none; border-color: #1a1a2e; }
        button {
          width: 100%;
          padding: 14px;
          background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
          color: white;
          border: none;
          border-radius: 8px;
          font-size: 16px;
          font-weight: 600;
          cursor: pointer;
        }
        button:hover { opacity: 0.9; }
        .error { color: #e74c3c; text-align: center; margin-bottom: 20px; }
        .icon { text-align: center; font-size: 48px; margin-bottom: 20px; }
      </style>
    </head>
    <body>
      <div class="login-box">
        <div class="icon">📊</div>
        <h1>PE Diligence</h1>
        <p class="subtitle">Private Equity Due Diligence Assistant</p>
        ${req.query.error ? '<p class="error">Invalid credentials</p>' : ''}
        <form method="POST" action="/login">
          <div class="form-group">
            <label>Login</label>
            <input type="text" name="username" required autofocus>
          </div>
          <div class="form-group">
            <label>Password</label>
            <input type="password" name="password" required>
          </div>
          <button type="submit">Sign In</button>
        </form>
      </div>
    </body>
    </html>
  `);
});

app.post('/login', (req, res) => {
  const { username, password } = req.body;
  if (username === VALID_USER && password === VALID_PASS) {
    req.session.authenticated = true;
    res.redirect('/');
  } else {
    res.redirect('/login?error=1');
  }
});

app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

// Main dashboard
app.get('/', requireAuth, (req, res) => {
  const userDeals = Array.from(deals.entries())
    .filter(([_, deal]) => deal.sessionId === req.session.id)
    .map(([id, deal]) => ({ id, ...deal }));

  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>PE Diligence Assistant</title>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { 
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          background: #f5f7fa;
          min-height: 100vh;
        }
        .header {
          background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
          color: white;
          padding: 20px 40px;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .header h1 { font-size: 24px; }
        .header a { color: white; text-decoration: none; opacity: 0.8; }
        .header a:hover { opacity: 1; }
        .container { max-width: 1400px; margin: 0 auto; padding: 30px; }
        .welcome { 
          background: white; 
          padding: 30px; 
          border-radius: 16px; 
          margin-bottom: 30px;
          box-shadow: 0 4px 20px rgba(0,0,0,0.08);
        }
        .welcome h2 { margin-bottom: 15px; color: #1a1a2e; }
        .welcome p { color: #666; line-height: 1.6; }
        .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 30px; }
        @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
        .card {
          background: white;
          border-radius: 16px;
          box-shadow: 0 4px 20px rgba(0,0,0,0.08);
          overflow: hidden;
        }
        .card-header {
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          color: white;
          padding: 20px;
          font-size: 18px;
          font-weight: 600;
        }
        .card-body { padding: 25px; }
        .form-group { margin-bottom: 20px; }
        label { display: block; margin-bottom: 8px; font-weight: 600; color: #333; }
        input[type="text"], textarea, select {
          width: 100%;
          padding: 12px;
          border: 2px solid #e0e0e0;
          border-radius: 8px;
          font-size: 14px;
        }
        textarea { min-height: 150px; resize: vertical; font-family: inherit; }
        input:focus, textarea:focus { outline: none; border-color: #667eea; }
        .file-upload {
          border: 2px dashed #ccc;
          padding: 30px;
          text-align: center;
          border-radius: 8px;
          cursor: pointer;
          transition: all 0.3s;
        }
        .file-upload:hover { border-color: #667eea; background: #f8f9ff; }
        .file-upload input { display: none; }
        .btn {
          display: inline-block;
          padding: 12px 24px;
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          color: white;
          border: none;
          border-radius: 8px;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
          text-decoration: none;
        }
        .btn:hover { opacity: 0.9; }
        .btn-block { width: 100%; }
        .deals-list { margin-top: 20px; }
        .deal-item {
          padding: 15px;
          border: 1px solid #eee;
          border-radius: 8px;
          margin-bottom: 10px;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .deal-item:hover { background: #f8f9ff; }
        .deal-name { font-weight: 600; color: #1a1a2e; }
        .deal-date { font-size: 12px; color: #999; }
        .selected-files { margin-top: 10px; font-size: 13px; color: #666; }
      </style>
    </head>
    <body>
      <div class="header">
        <h1>📊 PE Diligence Assistant</h1>
        <a href="/logout">Sign Out</a>
      </div>
      <div class="container">
        <div class="welcome">
          <h2>Welcome to PE Diligence</h2>
          <p>Upload company documents, call notes, and financial data. Get AI-powered due diligence checklists, risk analysis, investment memos, and deal scoring.</p>
        </div>
        <div class="grid">
          <div class="card">
            <div class="card-header">📁 New Deal Analysis</div>
            <div class="card-body">
              <form action="/analyze" method="POST" enctype="multipart/form-data">
                <div class="form-group">
                  <label>Company / Deal Name</label>
                  <input type="text" name="companyName" placeholder="e.g., Acme Corp Series B" required>
                </div>
                <div class="form-group">
                  <label>Upload Documents</label>
                  <label class="file-upload">
                    <input type="file" name="files" multiple accept=".pdf,.docx,.doc,.xlsx,.xls,.txt,.csv" onchange="updateFileList(this)">
                    <div>📄 Click to upload or drag files here</div>
                    <div style="font-size: 12px; color: #999; margin-top: 5px;">PDF, Word, Excel, TXT, CSV (max 50MB each)</div>
                  </label>
                  <div class="selected-files" id="selectedFiles"></div>
                </div>
                <div class="form-group">
                  <label>Notes / Additional Context</label>
                  <textarea name="notes" placeholder="Paste call notes, management observations, deal context, or any other relevant information..."></textarea>
                </div>
                <button type="submit" class="btn btn-block">🔍 Analyze Deal</button>
              </form>
            </div>
          </div>
          <div class="card">
            <div class="card-header">📋 Recent Analyses</div>
            <div class="card-body">
              ${userDeals.length === 0 ? 
                '<p style="color: #999; text-align: center; padding: 40px 0;">No analyses yet. Start by uploading a deal.</p>' :
                '<div class="deals-list">' + userDeals.map(deal => `
                  <div class="deal-item">
                    <div>
                      <div class="deal-name">${deal.companyName}</div>
                      <div class="deal-date">${new Date(deal.createdAt).toLocaleDateString()}</div>
                    </div>
                    <a href="/deal/${deal.id}" class="btn">View</a>
                  </div>
                `).join('') + '</div>'
              }
            </div>
          </div>
        </div>
      </div>
      <script>
        function updateFileList(input) {
          const container = document.getElementById('selectedFiles');
          if (input.files.length > 0) {
            container.innerHTML = '<strong>Selected:</strong> ' + 
              Array.from(input.files).map(f => f.name).join(', ');
          } else {
            container.innerHTML = '';
          }
        }
      </script>
    </body>
    </html>
  `);
});

// Analyze endpoint
app.post('/analyze', requireAuth, upload.array('files', 20), async (req, res) => {
  const { companyName, notes } = req.body;
  const files = req.files || [];
  
  // Extract text from all files
  let allContent = '';
  
  if (notes) {
    allContent += `\n--- User Notes ---\n${notes}\n`;
  }
  
  for (const file of files) {
    const text = await extractText(file);
    allContent += `\n--- File: ${file.originalname} ---\n${text}\n`;
  }
  
  if (!allContent.trim()) {
    return res.redirect('/?error=no-content');
  }
  
  // Create deal ID
  const dealId = Date.now().toString(36) + Math.random().toString(36).substr(2);
  
  // Store initial deal data
  deals.set(dealId, {
    companyName,
    content: allContent,
    files: files.map(f => f.originalname),
    createdAt: new Date(),
    sessionId: req.session.id,
    analyses: {}
  });
  
  res.redirect(`/deal/${dealId}`);
});

// Deal view
app.get('/deal/:id', requireAuth, async (req, res) => {
  const deal = deals.get(req.params.id);
  
  if (!deal) {
    return res.redirect('/');
  }
  
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>${deal.companyName} - PE Diligence</title>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { 
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          background: #f5f7fa;
          min-height: 100vh;
        }
        .header {
          background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
          color: white;
          padding: 20px 40px;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .header h1 { font-size: 20px; }
        .header a { color: white; text-decoration: none; opacity: 0.8; margin-left: 20px; }
        .container { max-width: 1400px; margin: 0 auto; padding: 30px; }
        .deal-header {
          background: white;
          padding: 30px;
          border-radius: 16px;
          margin-bottom: 30px;
          box-shadow: 0 4px 20px rgba(0,0,0,0.08);
        }
        .deal-header h2 { color: #1a1a2e; margin-bottom: 10px; }
        .deal-meta { color: #666; font-size: 14px; }
        .actions {
          display: flex;
          gap: 15px;
          flex-wrap: wrap;
          margin-bottom: 30px;
        }
        .btn {
          display: inline-block;
          padding: 14px 24px;
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          color: white;
          border: none;
          border-radius: 8px;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
          text-decoration: none;
        }
        .btn:hover { opacity: 0.9; }
        .btn:disabled { opacity: 0.5; cursor: not-allowed; }
        .btn-secondary { background: #6c757d; }
        .result-card {
          background: white;
          border-radius: 16px;
          margin-bottom: 20px;
          box-shadow: 0 4px 20px rgba(0,0,0,0.08);
          overflow: hidden;
        }
        .result-header {
          background: #f8f9fa;
          padding: 20px;
          font-weight: 600;
          border-bottom: 1px solid #eee;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .result-body {
          padding: 25px;
          white-space: pre-wrap;
          line-height: 1.7;
          font-size: 14px;
        }
        .result-body h1, .result-body h2, .result-body h3 { margin: 20px 0 10px; color: #1a1a2e; }
        .result-body h1:first-child, .result-body h2:first-child { margin-top: 0; }
        .result-body ul, .result-body ol { margin-left: 20px; margin-bottom: 15px; }
        .result-body li { margin-bottom: 8px; }
        .loading {
          text-align: center;
          padding: 40px;
          color: #666;
        }
        .spinner {
          display: inline-block;
          width: 40px;
          height: 40px;
          border: 3px solid #f3f3f3;
          border-top: 3px solid #667eea;
          border-radius: 50%;
          animation: spin 1s linear infinite;
          margin-bottom: 15px;
        }
        @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
        .tabs { display: flex; border-bottom: 2px solid #eee; margin-bottom: 20px; }
        .tab { 
          padding: 15px 25px; 
          cursor: pointer; 
          border-bottom: 2px solid transparent;
          margin-bottom: -2px;
          font-weight: 500;
        }
        .tab:hover { background: #f8f9fa; }
        .tab.active { border-bottom-color: #667eea; color: #667eea; }
        .tab-content { display: none; }
        .tab-content.active { display: block; }
      </style>
    </head>
    <body>
      <div class="header">
        <h1>📊 PE Diligence Assistant</h1>
        <div>
          <a href="/">← Dashboard</a>
          <a href="/logout">Sign Out</a>
        </div>
      </div>
      <div class="container">
        <div class="deal-header">
          <h2>${deal.companyName}</h2>
          <p class="deal-meta">
            Created: ${new Date(deal.createdAt).toLocaleString()} | 
            Files: ${deal.files.length > 0 ? deal.files.join(', ') : 'None'} |
            Content: ${Math.round(deal.content.length / 1000)}K characters
          </p>
        </div>
        
        <div class="actions">
          <button class="btn" onclick="runAnalysis('checklist')">✅ Generate DD Checklist</button>
          <button class="btn" onclick="runAnalysis('risks')">⚠️ Risk Flags & Questions</button>
          <button class="btn" onclick="runAnalysis('memo')">📝 Investment Memo</button>
          <button class="btn" onclick="runAnalysis('score')">📊 Deal Scorecard</button>
          <button class="btn btn-secondary" onclick="runAnalysis('all')">🚀 Run All Analyses</button>
        </div>
        
        <div class="tabs">
          <div class="tab active" onclick="showTab('checklist')">DD Checklist</div>
          <div class="tab" onclick="showTab('risks')">Risks & Questions</div>
          <div class="tab" onclick="showTab('memo')">Investment Memo</div>
          <div class="tab" onclick="showTab('score')">Scorecard</div>
        </div>
        
        <div id="checklist" class="tab-content active">
          <div class="result-card">
            <div class="result-header">✅ Due Diligence Checklist</div>
            <div class="result-body" id="checklist-content">
              ${deal.analyses.checklist || '<p style="color: #999;">Click "Generate DD Checklist" to analyze.</p>'}
            </div>
          </div>
        </div>
        
        <div id="risks" class="tab-content">
          <div class="result-card">
            <div class="result-header">⚠️ Risk Flags & Management Questions</div>
            <div class="result-body" id="risks-content">
              ${deal.analyses.risks || '<p style="color: #999;">Click "Risk Flags & Questions" to analyze.</p>'}
            </div>
          </div>
        </div>
        
        <div id="memo" class="tab-content">
          <div class="result-card">
            <div class="result-header">📝 Investment Memo</div>
            <div class="result-body" id="memo-content">
              ${deal.analyses.memo || '<p style="color: #999;">Click "Investment Memo" to generate.</p>'}
            </div>
          </div>
        </div>
        
        <div id="score" class="tab-content">
          <div class="result-card">
            <div class="result-header">📊 Deal Scorecard</div>
            <div class="result-body" id="score-content">
              ${deal.analyses.score || '<p style="color: #999;">Click "Deal Scorecard" to generate.</p>'}
            </div>
          </div>
        </div>
      </div>
      
      <script>
        function showTab(name) {
          document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
          document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
          document.querySelector('.tab-content#' + name).classList.add('active');
          document.querySelectorAll('.tab').forEach(t => {
            if (t.textContent.toLowerCase().includes(name.substring(0,4))) t.classList.add('active');
          });
        }
        
        async function runAnalysis(type) {
          const types = type === 'all' ? ['checklist', 'risks', 'memo', 'score'] : [type];
          
          for (const t of types) {
            const contentEl = document.getElementById(t + '-content');
            contentEl.innerHTML = '<div class="loading"><div class="spinner"></div><div>Analyzing with AI...</div></div>';
            showTab(t);
            
            try {
              const response = await fetch('/analyze/${req.params.id}/' + t, { method: 'POST' });
              const data = await response.json();
              contentEl.innerHTML = data.result.replace(/\\n/g, '<br>').replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>');
            } catch (err) {
              contentEl.innerHTML = '<p style="color: #e74c3c;">Error: ' + err.message + '</p>';
            }
          }
        }
      </script>
    </body>
    </html>
  `);
});

// Analysis endpoints
app.post('/analyze/:id/checklist', requireAuth, async (req, res) => {
  const deal = deals.get(req.params.id);
  if (!deal) return res.status(404).json({ error: 'Deal not found' });
  
  const result = await generateChecklist(deal.content);
  deal.analyses.checklist = result;
  res.json({ result });
});

app.post('/analyze/:id/risks', requireAuth, async (req, res) => {
  const deal = deals.get(req.params.id);
  if (!deal) return res.status(404).json({ error: 'Deal not found' });
  
  const result = await generateRiskFlags(deal.content);
  deal.analyses.risks = result;
  res.json({ result });
});

app.post('/analyze/:id/memo', requireAuth, async (req, res) => {
  const deal = deals.get(req.params.id);
  if (!deal) return res.status(404).json({ error: 'Deal not found' });
  
  const result = await generateMemo(deal.content, deal.companyName);
  deal.analyses.memo = result;
  res.json({ result });
});

app.post('/analyze/:id/score', requireAuth, async (req, res) => {
  const deal = deals.get(req.params.id);
  if (!deal) return res.status(404).json({ error: 'Deal not found' });
  
  const result = await generateScore(deal.content);
  deal.analyses.score = result;
  res.json({ result });
});

app.listen(PORT, () => {
  console.log(`PE Diligence running on port ${PORT}`);
});
