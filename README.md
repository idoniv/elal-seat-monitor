# ✈️ El Al Seat Monitor

מעקב אוטומטי אחר זמינות מקומות באתר אלעל — שולח התראה ל-Telegram כשמתפנה מקום לאירופה.

## מה זה עושה?

- **כל 10 דקות** — GitHub Actions מריץ את הסקריפט
- **Playwright** פותח את אתר אלעל (כדפדפן אמיתי, עוקף JavaScript)
- מחפש טיסות **TLV → אירופה** בשבועיים הקרובים
- מזהה **מקומות פנויים חדשים** (לא שלח עליהם כבר)
- שולח **הודעת Telegram** עם פרטי הטיסה

---

## הגדרה — 15 דקות

### שלב 1: צור Telegram Bot

1. פתח Telegram, חפש `@BotFather`
2. שלח `/newbot` → תן שם → קבל **Bot Token** (נראה כך: `1234567890:ABCdef...`)
3. שלח הודעה לבוט שיצרת
4. גש ל: `https://api.telegram.org/bot<TOKEN>/getUpdates`
5. חפש `"chat":{"id":` — זה ה-**Chat ID** שלך

### שלב 2: צור GitHub Repository

```bash
git init elal-monitor
cd elal-monitor
# העתק את כל הקבצים לתיקייה
git add .
git commit -m "Initial El Al monitor"
git remote add origin https://github.com/YOUR_USERNAME/elal-monitor.git
git push -u origin main
```

### שלב 3: הגדר Secrets ב-GitHub

ב-GitHub repo שלך → **Settings → Secrets and variables → Actions → New repository secret**:

| שם ה-Secret | הערך |
|---|---|
| `TELEGRAM_BOT_TOKEN` | הטוקן מ-BotFather |
| `TELEGRAM_CHAT_ID` | ה-Chat ID שלך |

### שלב 4: הפעל

- GitHub Actions יתחיל לרוץ אוטומטית כל 10 דקות
- להפעלה ידנית: **Actions → El Al Seat Monitor → Run workflow**

---

## Debug

אם הסקריפט לא מוצא טיסות:
1. לך ל-**Actions** → לחץ על הרצה אחרונה
2. הורד את **debug artifacts** (screenshot + HTML)
3. בדוק מה אלעל מחזירים בפועל
4. עדכן את selectors ב-`scraper.js` בהתאם

---

## שינוי הגדרות

ב-`.github/workflows/monitor.yml`:
```yaml
DAYS_AHEAD: '14'   # שנה ל-7 לשבוע אחד, 30 לחודש
```

ב-`scraper.js`:
```js
const EUROPE_DESTINATIONS = [...]  # הוסף/הסר יעדים לפי IATA code
```

---

## מבנה הקבצים

```
elal-monitor/
├── scraper.js              # הסקריפט הראשי
├── package.json
├── last_seen.json          # state (נוצר אוטומטית)
└── .github/
    └── workflows/
        └── monitor.yml     # GitHub Actions cron
```
