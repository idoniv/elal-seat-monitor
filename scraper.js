const { chromium } = require('playwright-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
chromium.use(StealthPlugin());

// ── Config ──────────────────────────────────────────────────────────────────
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID   = process.env.TELEGRAM_CHAT_ID;
const DAYS_AHEAD         = parseInt(process.env.DAYS_AHEAD || '14');  // שבועיים קדימה
const STATE_FILE         = './last_seen.json';

// יעדי אירופה שאלעל מפעילה
const EUROPE_DESTINATIONS = [
  'LHR', 'LGW',  // לונדון
  'CDG', 'ORY',  // פריז
  'BCN',          // ברצלונה
  'FCO', 'CIA',  // רומא
  'AMS',          // אמסטרדם
  'FRA', 'MUC',  // גרמניה
  'MAD',          // מדריד
  'ATH',          // אתונה
  'VIE',          // וינה
  'ZRH',          // ציריך
  'BRU',          // בריסל
  'PRG',          // פראג
  'WAW',          // ורשה
  'BUD',          // בודפשט
  'CPH',          // קופנהגן
  'ARN',          // סטוקהולם
  'OSL',          // אוסלו
  'HEL',          // הלסינקי
  'DUB',          // דבלין
  'LIS',          // ליסבון
  'MXP', 'LIN',  // מילאן
  'NCE',          // ניס
  'TLN',          // טאלין
];

// ── Telegram ─────────────────────────────────────────────────────────────────
async function sendTelegram(message) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.log('[TELEGRAM] Not configured, printing to console:');
    console.log(message);
    return;
  }
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text: message,
      parse_mode: 'HTML',
    }),
  });
  if (!res.ok) {
    console.error('[TELEGRAM] Failed:', await res.text());
  }
}

// ── State (prevent duplicate alerts) ────────────────────────────────────────
const fs = require('fs');

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function makeKey(flight) {
  return `${flight.date}_${flight.destination}_${flight.flightNum}_${flight.seatClass}`;
}

// ── Date helpers ─────────────────────────────────────────────────────────────
function getDateRange(daysAhead) {
  const dates = [];
  const today = new Date();
  for (let i = 0; i <= daysAhead; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    dates.push(d.toISOString().split('T')[0]); // YYYY-MM-DD
  }
  return dates;
}

// ── Scraper ───────────────────────────────────────────────────────────────────
async function scrapeElAl() {
  console.log(`[${new Date().toISOString()}] Starting scrape...`);

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
    ],
  });

  let allFlights = [];

  try {
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 800 },
      locale: 'he-IL',
      extraHTTPHeaders: {
        'Accept-Language': 'he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7',
      },
    });
    const page = await context.newPage();

    console.log('[SCRAPER] Loading El Al seat availability page...');
    await page.goto('https://www.elal.com/heb/seat-availability', {
      waitUntil: 'load',
      timeout: 90000,
    });

    // Extra wait for dynamic content to render
    await page.waitForTimeout(5000);

    // Wait for the flight table to appear
    await page.waitForSelector('table, .flight-row, [class*="flight"], [class*="seat"]', {
      timeout: 30000,
    }).catch(() => console.log('[SCRAPER] Timeout waiting for flight elements'));

    // Dump page content for debugging (first run)
    const pageTitle = await page.title();
    console.log(`[SCRAPER] Page title: ${pageTitle}`);

    // Try to extract flight data from various possible structures
    allFlights = await page.evaluate((europeDests) => {
      const flights = [];

      // Strategy 1: Look for table rows
      const rows = document.querySelectorAll('tr');
      rows.forEach(row => {
        const cells = Array.from(row.querySelectorAll('td, th')).map(c => c.innerText.trim());
        if (cells.length >= 3) {
          const rowText = cells.join(' ');
          // Look for IATA codes that match European destinations
          europeDests.forEach(dest => {
            if (rowText.includes(dest)) {
              flights.push({ raw: rowText, source: 'table', destination: dest });
            }
          });
        }
      });

      // Strategy 2: Look for flight cards / list items
      const possibleSelectors = [
        '[class*="flight"]',
        '[class*="route"]',
        '[class*="availability"]',
        '[class*="seat"]',
        '.row',
        '[data-destination]',
        '[data-route]',
      ];

      possibleSelectors.forEach(sel => {
        document.querySelectorAll(sel).forEach(el => {
          const text = el.innerText || el.textContent || '';
          europeDests.forEach(dest => {
            if (text.includes(dest) || text.includes('TLV')) {
              flights.push({ raw: text.trim().substring(0, 200), source: sel, destination: dest });
            }
          });
        });
      });

      // Strategy 3: Grab all visible text and look for patterns
      const bodyText = document.body.innerText;
      const lines = bodyText.split('\n').filter(l => l.trim().length > 5);
      europeDests.forEach(dest => {
        lines.forEach(line => {
          if (line.includes(dest)) {
            flights.push({ raw: line.trim(), source: 'bodyText', destination: dest });
          }
        });
      });

      return flights;
    }, EUROPE_DESTINATIONS);

    console.log(`[SCRAPER] Raw matches found: ${allFlights.length}`);

    // If nothing found, save a screenshot for debugging
    if (allFlights.length === 0) {
      await page.screenshot({ path: './debug_screenshot.png', fullPage: true });
      console.log('[SCRAPER] No flights found. Screenshot saved to debug_screenshot.png');

      // Save HTML for inspection
      const html = await page.content();
      fs.writeFileSync('./debug_page.html', html);
      console.log('[SCRAPER] HTML saved to debug_page.html');
    }

  } finally {
    await browser.close();
  }

  return allFlights;
}

// ── Parse raw flight data into structured objects ────────────────────────────
function parseFlights(rawFlights) {
  const dateRange = getDateRange(DAYS_AHEAD);
  const parsed = [];

  rawFlights.forEach(item => {
    const text = item.raw;

    // Try to extract date (various formats: DD/MM, DD.MM, YYYY-MM-DD)
    const dateMatch =
      text.match(/(\d{1,2})[\/\.](\d{1,2})[\/\.]?(\d{2,4})?/) ||
      text.match(/(\d{4})-(\d{2})-(\d{2})/);

    // Try to extract flight number (LY + digits)
    const flightMatch = text.match(/LY\s*(\d{2,4})/i);

    // Try to extract seat class
    const classMatch = text.match(/business|economy|עסקי|תיירות/i);

    // Try to extract seat count
    const seatMatch = text.match(/(\d+)\s*(מקומות|seats?|available|פנויים)/i);

    const flight = {
      destination: item.destination,
      raw: text,
      date: dateMatch ? dateMatch[0] : 'unknown',
      flightNum: flightMatch ? `LY${flightMatch[1]}` : 'unknown',
      seatClass: classMatch ? classMatch[0] : 'unknown',
      seats: seatMatch ? parseInt(seatMatch[1]) : null,
    };

    // Only include flights within our date range (best effort)
    parsed.push(flight);
  });

  // Deduplicate
  const seen = new Set();
  return parsed.filter(f => {
    const key = makeKey(f);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ── Format Telegram message ──────────────────────────────────────────────────
function formatAlert(newFlights, total) {
  const lines = [
    `✈️ <b>El Al — מקומות פנויים לאירופה!</b>`,
    `🕐 ${new Date().toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })}`,
    `📊 סה"כ ${total} רשומות | ${newFlights.length} חדשות`,
    '',
  ];

  newFlights.slice(0, 10).forEach(f => {
    lines.push(`🛫 <b>${f.destination}</b> | ${f.date} | ${f.flightNum}`);
    if (f.seatClass !== 'unknown') lines.push(`   📌 ${f.seatClass}`);
    if (f.seats) lines.push(`   💺 ${f.seats} מקומות`);
    lines.push('');
  });

  if (newFlights.length > 10) {
    lines.push(`... ועוד ${newFlights.length - 10} טיסות`);
  }

  lines.push(`🔗 <a href="https://www.elal.com/heb/seat-availability">לאתר אלעל</a>`);

  return lines.join('\n');
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  const state = loadState();

  let rawFlights;
  try {
    rawFlights = await scrapeElAl();
  } catch (err) {
    console.error('[ERROR] Scrape failed:', err.message);
    await sendTelegram(`⚠️ El Al Monitor: שגיאה בסריקה\n${err.message}`);
    process.exit(1);
  }

  const flights = parseFlights(rawFlights);
  console.log(`[PARSER] Parsed ${flights.length} unique flights`);

  // Find new ones not seen before
  const newFlights = flights.filter(f => !state[makeKey(f)]);

  if (newFlights.length > 0) {
    console.log(`[ALERT] ${newFlights.length} new flights found! Sending Telegram...`);
    const message = formatAlert(newFlights, flights.length);
    await sendTelegram(message);

    // Mark as seen
    newFlights.forEach(f => { state[makeKey(f)] = new Date().toISOString(); });
    saveState(state);
  } else {
    console.log('[OK] No new availability. Nothing to report.');
  }

  // Clear old state entries (older than 30 days)
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  Object.keys(state).forEach(key => {
    if (new Date(state[key]) < cutoff) delete state[key];
  });
  saveState(state);
}

main().catch(err => {
  console.error('[FATAL]', err);
  process.exit(1);
});
