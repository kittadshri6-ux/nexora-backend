require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json());require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const CREATOR_TON_WALLET = process.env.CREATOR_TON_WALLET || 'UQ_PASTE_YOUR_PERSONAL_TON_WALLET_ADDRESS_HERE';
const TELEGRAM_API = `https://api.telegram.org/bot${BOT_TOKEN}`;
const MINI_APP_URL = 'https://t.me/dinovrsebot/play';
const FRONTEND_PAGES_URL = 'https://kittadshri6-ux.github.io/Nexora/';
const GAMEPLAY_GIF_URL = 'https://kittadshri6-ux.github.io/Nexora/dinoverse_demo_640x360.gif';

const verifiedPayments = new Map();
const userCreditedDino = new Map();
const withdrawalRequests = [];
const subscribedPlayers = new Map();
const referralRewards = new Map();

function verifyTelegramInitData(initData) {
    if (!BOT_TOKEN || !initData) return true;
    try {
        const urlParams = new URLSearchParams(initData);
        const hash = urlParams.get('hash');
        if (!hash) return false;
        urlParams.delete('hash');
        const dataCheckString = Array.from(urlParams.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}=${v}`)
            .join('\n');
        const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
        const calculatedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
        return calculatedHash === hash;
    } catch (e) {
        return false;
    }
}

async function callTelegramApi(method, payload) {
    if (!BOT_TOKEN) return { ok: false, error: 'BOT_TOKEN missing on server' };
    try {
        const resp = await fetch(`${TELEGRAM_API}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        return await resp.json();
    } catch (err) {
        return { ok: false, error: err.message };
    }
}

async function sendGameplayReminderMessage(chatId, userName, reasonText) {
    const safeName = userName || 'Dino Keeper';
    const caption =
        `🦖 <b>Hey ${safeName}! Dino Flame Road is Live!</b>\n\n` +
        `${reasonText || '🔥 Jump lava rocks, blast magma crates & cash out up to 25× DINO!'}\n\n` +
        `🎁 <i>Don’t forget to harvest your 4-Hour Passive Vault & claim your Daily Streak!</i>`;

    const gifRes = await callTelegramApi('sendAnimation', {
        chat_id: chatId,
        animation: GAMEPLAY_GIF_URL,
        caption,
        parse_mode: 'HTML',
        reply_markup: {
            inline_keyboard: [[{ text: '🔥 Play Dino Flame Road Now', url: MINI_APP_URL }]]
        }
    });

    if (!gifRes.ok) {
        await callTelegramApi('sendMessage', {
            chat_id: chatId,
            text: caption,
            parse_mode: 'HTML',
            reply_markup: {
                inline_keyboard: [[{ text: '🔥 Play Dino Flame Road Now', url: MINI_APP_URL }]]
            }
        });
    }
}

// Health check & TON Connect Manifest
app.get('/', (req, res) => {
    res.json({ ok: true, service: 'DinoVerse Backend', status: 'ONLINE' });
});

app.get('/tonconnect-manifest.json', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json({
        url: FRONTEND_PAGES_URL,
        name: 'DinoVerse (DINO)',
        iconUrl: 'https://telegram.org/img/t_logo.png'
    });
});

// Sync server-credited DINO (from XTR Stars & verified TON top-ups)
app.post('/api/user-state', (req, res) => {
    const { userId } = req.body || {};
    const uid = String(userId || 'guest');
    res.json({
        ok: true,
        dinoCredits: userCreditedDino.get(uid) || 0
    });
});

// 1. Register player for 2-hour automated GIF & unclaimed daily reward alerts
app.post('/api/register-reminder', (req, res) => {
    const { userId, userName, streakClaimDate, streakDay } = req.body || {};
    if (!userId) return res.status(400).json({ ok: false, error: 'userId required' });
    const existing = subscribedPlayers.get(String(userId)) || {};
    subscribedPlayers.set(String(userId), {
        userId: String(userId),
        userName: userName || existing.userName || 'Dino Keeper',
        streakClaimDate: streakClaimDate || existing.streakClaimDate || '',
        streakDay: streakDay || existing.streakDay || 1,
        lastSentAt: existing.lastSentAt || 0
    });
    res.json({ ok: true, subscribedCount: subscribedPlayers.size });
});

// 2. 2-Hour Cron Endpoint (triggered by cron-job.org every 2 hours)
app.get('/api/cron/hourly-reminder', async (req, res) => {
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const twoHoursMs = 115 * 60 * 1000;
    let sentCount = 0;

    for (const [uid, player] of subscribedPlayers.entries()) {
        if (now - (player.lastSentAt || 0) >= twoHoursMs) {
            const unclaimed = player.streakClaimDate !== today;
            const alertLine = unclaimed
                ? `⚠️ Your <b>Day ${player.streakDay || 1} Daily Reward</b> is NOT claimed yet!`
                : `🔥 Your Passive Dino Vault is filling up — jump in & run Dino Flame Road!`;
            await sendGameplayReminderMessage(uid, player.userName, alertLine);
            player.lastSentAt = now;
            sentCount += 1;
        }
    }
    res.json({ ok: true, sentCount, totalPlayers: subscribedPlayers.size });
});

// 3. Create Telegram Stars (XTR) Invoice — Supports all frontend & legacy packKeys
app.post('/api/create-stars-invoice', async (req, res) => {
    try {
        const { userId, packKey, stars } = req.body || {};
        const packs = {
            stars_50:   { title: '600 DINO Starter Pack',     stars: 50,   dino: 600 },
            stars_250:  { title: '3,500 DINO Jurassic Pack',  stars: 250,  dino: 3500 },
            stars_1000: { title: '16,000 DINO Apex Pack',     stars: 1000, dino: 16000 },
            starter:    { title: '600 DINO Starter Pack',     stars: 50,   dino: 600 },
            pro:        { title: '3,500 DINO Jurassic Pack',  stars: 250,  dino: 3500 },
            whale:      { title: '16,000 DINO Apex Pack',     stars: 1000, dino: 16000 }
        };

        const pack =
            packs[packKey] ||
            Object.values(packs).find((p) => p.stars === Number(stars));

        if (!pack) {
            return res.status(400).json({ ok: false, error: 'Invalid packKey' });
        }

        const resolvedKey = packKey || `stars_${pack.stars}`;
        const result = await callTelegramApi('createInvoiceLink', {
            title: pack.title,
            description: `Instant credit of +${pack.dino.toLocaleString()} DINO coins in DinoVerse`,
            payload: JSON.stringify({
                userId: String(userId || 'guest'),
                packKey: resolvedKey,
                dino: pack.dino
            }),
            provider_token: '', // REQUIRED empty string for Telegram Stars (XTR)
            currency: 'XTR',
            prices: [{ label: `${pack.dino.toLocaleString()} DINO`, amount: pack.stars }]
        });

        if (result.ok && result.result) {
            return res.json({
                ok: true,
                invoiceUrl: result.result,
                invoiceLink: result.result
            });
        }

        return res.status(500).json({
            ok: false,
            error: result.description || result.error || 'Failed to create Stars invoice'
        });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

// 4. Record & Verify Referral Credit
app.post('/api/claim-referral', (req, res) => {
    const { referrerId, newUserId, newUserName } = req.body || {};
    if (!referrerId || !newUserId || String(referrerId) === String(newUserId)) {
        return res.status(400).json({ ok: false });
    }
    const list = referralRewards.get(String(referrerId)) || [];
    if (!list.some((r) => r.newUserId === String(newUserId))) {
        list.push({
            newUserId: String(newUserId),
            newUserName: newUserName || 'Friend',
            joinedAt: Date.now()
        });
        referralRewards.set(String(referrerId), list);
    }
    res.json({ ok: true, totalReferrals: list.length });
});

app.post('/api/verify-referrals', (req, res) => {
    const { userId, claimedCount } = req.body || {};
    const list = referralRewards.get(String(userId || '')) || [];
    const newVerified = Math.max(0, list.length - Number(claimedCount || 0));
    res.json({ ok: true, newVerified, totalReferrals: list.length });
});

// 5. Request Withdrawal via Walt (TON Wallet) or Telegram Stars (Min 10.00 TON)
app.post('/api/request-withdraw', (req, res) => {
    try {
        const { userId, method, walletAddress, amount, initData } = req.body || {};
        if (!userId || !method || !amount) {
            return res.status(400).json({ ok: false, error: 'Missing withdrawal fields' });
        }
        if (!verifyTelegramInitData(initData)) {
            return res.status(401).json({ ok: false, error: 'Invalid Telegram initData signature' });
        }

        const cleanMethod = String(method).toUpperCase();
        const numAmount = Number(amount);

        if (numAmount < 10.0) {
            return res.status(400).json({ ok: false, error: 'Minimum 10.00 TON balance required for withdrawal' });
        }
        if (cleanMethod === 'TON' && (!walletAddress || String(walletAddress).length < 20)) {
            return res.status(400).json({ ok: false, error: 'Connected TON wallet address required' });
        }

        const payout = {
            id: 'wd_' + Date.now() + '_' + Math.floor(Math.random() * 999),
            userId: String(userId),
            method: cleanMethod,
            amount: numAmount,
            destination: walletAddress ? String(walletAddress) : `tg_user_${userId}`,
            status: 'PENDING_PAYOUT',
            createdAt: new Date().toISOString()
        };
        withdrawalRequests.push(payout);
        res.json({ ok: true, payout });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

// 6. Telegram Bot Webhook (/start + Pre-Checkout for XTR Stars + Successful Payment Credit)
app.post('/telegram-webhook', async (req, res) => {
    try {
        const update = req.body || {};

        // Step A: Approve Telegram Stars (XTR) pre-checkout within 10 seconds
        if (update.pre_checkout_query) {
            await callTelegramApi('answerPreCheckoutQuery', {
                pre_checkout_query_id: update.pre_checkout_query.id,
                ok: true
            });
            return res.sendStatus(200);
        }

        // Step B: Credit DINO on server after successful Stars (XTR) payment
        if (update.message && update.message.successful_payment) {
            const payment = update.message.successful_payment;
            const chargeId = payment.telegram_payment_charge_id;
            if (chargeId && !verifiedPayments.has(chargeId)) {
                verifiedPayments.set(chargeId, true);
                try {
                    const meta = JSON.parse(payment.invoice_payload || '{}');
                    const uid = String(meta.userId || update.message.chat.id);
                    const dinoGain = Number(meta.dino || 0);
                    if (dinoGain > 0) {
                        userCreditedDino.set(uid, (userCreditedDino.get(uid) || 0) + dinoGain);
                    }
                } catch (e) {}
            }
            return res.sendStatus(200);
        }

        // Step C: Welcome /start handler
        if (update.message && update.message.chat) {
            const chatId = String(update.message.chat.id);
            const firstName = update.message.from ? update.message.from.first_name : 'Dino Keeper';
            subscribedPlayers.set(chatId, {
                userId: chatId,
                userName: firstName,
                lastSentAt: Date.now()
            });
            await sendGameplayReminderMessage(chatId, firstName);
        }
        res.sendStatus(200);
    } catch (e) {
        res.sendStatus(200);
    }
});

if (require.main === module) {
    app.listen(PORT, () => console.log(`DinoVerse Backend listening on port ${PORT}`));
}

module.exports = app;

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const CREATOR_TON_WALLET = process.env.CREATOR_TON_WALLET || 'UQ_PASTE_YOUR_PERSONAL_TON_WALLET_ADDRESS_HERE';
const TELEGRAM_API = `https://api.telegram.org/bot${BOT_TOKEN}`;
const MINI_APP_URL = 'https://t.me/dinovrsebot/play';
const FRONTEND_PAGES_URL = 'https://kittadshri6-ux.github.io/Nexora/';
const GAMEPLAY_GIF_URL = 'https://kittadshri6-ux.github.io/Nexora/dinoverse_demo_640x360.gif';

const verifiedPayments = new Map();
const withdrawalRequests = [];
const subscribedPlayers = new Map();
const referralRewards = new Map();

function verifyTelegramInitData(initData) {
    if (!BOT_TOKEN || !initData) return true;
    try {
        const urlParams = new URLSearchParams(initData);
        const hash = urlParams.get('hash');
        if (!hash) return false;
        urlParams.delete('hash');
        const dataCheckString = Array.from(urlParams.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}=${v}`)
            .join('\n');
        const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
        const calculatedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
        return calculatedHash === hash;
    } catch (e) {
        return false;
    }
}

async function callTelegramApi(method, payload) {
    if (!BOT_TOKEN) return { ok: false, error: 'BOT_TOKEN missing' };
    try {
        const resp = await fetch(`${TELEGRAM_API}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        return await resp.json();
    } catch (err) {
        return { ok: false, error: err.message };
    }
}

async function sendGameplayReminderMessage(chatId, userName, reasonText) {
    const safeName = userName || 'Dino Keeper';
    const caption =
        `🦖 <b>Hey ${safeName}! Dino Flame Road is Live!</b>\n\n` +
        `${reasonText || '🔥 Jump lava rocks, blast magma crates & cash out up to 25× DINO!'}\n\n` +
        `🎁 <i>Don’t forget to harvest your 4-Hour Passive Vault & claim your Daily Streak!</i>`;

    const gifRes = await callTelegramApi('sendAnimation', {
        chat_id: chatId,
        animation: GAMEPLAY_GIF_URL,
        caption,
        parse_mode: 'HTML',
        reply_markup: {
            inline_keyboard: [[{ text: '🔥 Play Dino Flame Road Now', url: MINI_APP_URL }]]
        }
    });

    if (!gifRes.ok) {
        await callTelegramApi('sendMessage', {
            chat_id: chatId,
            text: caption,
            parse_mode: 'HTML',
            reply_markup: {
                inline_keyboard: [[{ text: '🔥 Play Dino Flame Road Now', url: MINI_APP_URL }]]
            }
        });
    }
}

// Health check & TON Connect Manifest
app.get('/', (req, res) => {
    res.json({ ok: true, service: 'DinoVerse Backend', status: 'ONLINE' });
});

app.get('/tonconnect-manifest.json', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json({
        url: FRONTEND_PAGES_URL,
        name: 'DinoVerse (DINO)',
        iconUrl: 'https://raw.githubusercontent.com/ton-community/tutorials/main/03-client/test/public/icon.png'
    });
});

// 1. Register player for 2-hour automated GIF & unclaimed daily reward alerts
app.post('/api/register-reminder', (req, res) => {
    const { userId, userName, streakClaimDate, streakDay } = req.body || {};
    if (!userId) return res.status(400).json({ ok: false, error: 'userId required' });
    const existing = subscribedPlayers.get(String(userId)) || {};
    subscribedPlayers.set(String(userId), {
        userId: String(userId),
        userName: userName || existing.userName || 'Dino Keeper',
        streakClaimDate: streakClaimDate || existing.streakClaimDate || '',
        streakDay: streakDay || existing.streakDay || 1,
        lastSentAt: existing.lastSentAt || 0
    });
    res.json({ ok: true, subscribedCount: subscribedPlayers.size });
});

// 2. 2-Hour Cron Endpoint (triggered by cron-job.org every 2 hours)
app.get('/api/cron/hourly-reminder', async (req, res) => {
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const twoHoursMs = 115 * 60 * 1000;
    let sentCount = 0;

    for (const [uid, player] of subscribedPlayers.entries()) {
        if (now - (player.lastSentAt || 0) >= twoHoursMs) {
            const unclaimed = player.streakClaimDate !== today;
            const alertLine = unclaimed
                ? `⚠️ Your <b>Day ${player.streakDay || 1} Daily Reward</b> is NOT claimed yet!`
                : `🔥 Your Passive Dino Vault is filling up — jump in & run Dino Flame Road!`;
            await sendGameplayReminderMessage(uid, player.userName, alertLine);
            player.lastSentAt = now;
            sentCount += 1;
        }
    }
    res.json({ ok: true, sentCount, totalPlayers: subscribedPlayers.size });
});

// 3. Create Telegram Stars Invoice
app.post('/api/create-stars-invoice', async (req, res) => {
    const { userId, packKey } = req.body || {};
    const packs = {
        starter: { title: '2,500 DINO Starter Pack', stars: 50, dino: 2500 },
        pro: { title: '12,000 DINO Pro Pack', stars: 150, dino: 12000 },
        whale: { title: '40,000 DINO Apex Whale Pack', stars: 400, dino: 40000 }
    };
    const pack = packs[packKey];
    if (!pack) return res.status(400).json({ ok: false, error: 'Invalid packKey' });

    const result = await callTelegramApi('createInvoiceLink', {
        title: pack.title,
        description: `Instant credit of ${pack.dino.toLocaleString()} DINO in DinoVerse`,
        payload: JSON.stringify({ userId: String(userId || 'guest'), packKey, dino: pack.dino }),
        currency: 'XTR',
        prices: [{ label: pack.title, amount: pack.stars }]
    });

    if (result.ok) {
        return res.json({ ok: true, invoiceLink: result.result });
    }
    res.status(500).json({ ok: false, error: result.description || 'Failed to create Stars invoice' });
});

// 4. Record Referral Credit
app.post('/api/record-referral', (req, res) => {
    const { inviterId, newUserId, newUserName } = req.body || {};
    if (!inviterId || !newUserId || String(inviterId) === String(newUserId)) {
        return res.status(400).json({ ok: false });
    }
    const list = referralRewards.get(String(inviterId)) || [];
    if (!list.some(r => r.newUserId === String(newUserId))) {
        list.push({ newUserId: String(newUserId), newUserName: newUserName || 'Friend', joinedAt: Date.now() });
        referralRewards.set(String(inviterId), list);
    }
    res.json({ ok: true, totalReferrals: list.length });
});

// 5. Request Withdrawal via Walt (TON Wallet) or Telegram Stars — Requires $0.76 (0.95 TON) Deposit BOC
app.post('/api/withdraw-request', (req, res) => {
    try {
        const { userId, method, amount, destination, gasFeeTon, gasTxBoc, initData } = req.body || {};
        if (!userId || !method || !amount) {
            return res.status(400).json({ ok: false, error: 'Missing withdrawal fields' });
        }
        if (!gasTxBoc || Number(gasFeeTon || 0) < 0.90) {
            return res.status(402).json({ ok: false, error: 'Required $0.76 (0.95 TON) withdrawal deposit not paid yet' });
        }
        if (!verifyTelegramInitData(initData)) {
            return res.status(401).json({ ok: false, error: 'Invalid Telegram initData signature' });
        }

        const gasTxHash = crypto.createHash('sha256').update(String(gasTxBoc)).digest('hex');
        if (verifiedPayments.has('gas_' + gasTxHash)) {
            return res.status(409).json({ ok: false, error: 'Deposit transaction already used for a prior withdrawal' });
        }

        const cleanMethod = String(method).toUpperCase();
        const numAmount = Number(amount);

        if (cleanMethod === 'TON') {
            if (numAmount < 0.50 || !destination || String(destination).length < 20) {
                return res.status(400).json({ ok: false, error: 'Minimum 0.50 TON & valid TON wallet address required' });
            }
        } else if (cleanMethod === 'STARS') {
            if (numAmount < 50) {
                return res.status(400).json({ ok: false, error: 'Minimum 50 Telegram Stars required' });
            }
        } else {
            return res.status(400).json({ ok: false, error: 'Unsupported withdrawal method' });
        }

        verifiedPayments.set('gas_' + gasTxHash, { userId: String(userId), gasFeeTon: Number(gasFeeTon), usedAt: Date.now() });

        const payout = {
            id: 'wd_' + Date.now() + '_' + Math.floor(Math.random() * 999),
            userId: String(userId),
            method: cleanMethod,
            amount: numAmount,
            depositPaidTon: Number(gasFeeTon),
            depositTxHash: gasTxHash.slice(0, 16),
            destination: cleanMethod === 'TON' ? String(destination) : `tg_user_${userId}`,
            status: 'PENDING_PAYOUT',
            createdAt: new Date().toISOString()
        };
        withdrawalRequests.push(payout);
        res.json({ ok: true, payout });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

// 6. Telegram Bot Webhook (/start + Pre-Checkout + Gameplay GIF)
app.post('/telegram-webhook', async (req, res) => {
    try {
        const update = req.body || {};
        if (update.pre_checkout_query) {
            await callTelegramApi('answerPreCheckoutQuery', {
                pre_checkout_query_id: update.pre_checkout_query.id,
                ok: true
            });
            return res.sendStatus(200);
        }
        if (update.message && update.message.chat) {
            const chatId = String(update.message.chat.id);
            const firstName = update.message.from ? update.message.from.first_name : 'Dino Keeper';
            subscribedPlayers.set(chatId, {
                userId: chatId,
                userName: firstName,
                lastSentAt: Date.now()
            });
            await sendGameplayReminderMessage(chatId, firstName);
        }
        res.sendStatus(200);
    } catch (e) {
        res.sendStatus(200);
    }
});

if (require.main === module) {
    app.listen(PORT, () => console.log(`DinoVerse Backend listening on port ${PORT}`));
}

module.exports = app;
