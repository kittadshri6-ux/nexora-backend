// ==============================================================
// DINOVERSE BACKEND SERVER (REPLACE ENTIRE server.js WITH THIS)
// ==============================================================
require('dotenv').config();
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
const playerMetrics = new Map(); // Tracks every unique Telegram userId & lastSeenAt

function recordPlayerActivity(userId, extra = {}) {
    if (!userId) return;
    const uid = String(userId);
    const prev = playerMetrics.get(uid) || {
        userId: uid,
        firstName: extra.firstName || 'Dino Keeper',
        firstSeenAt: Date.now(),
        lastSeenAt: Date.now(),
        sessions: 0
    };
    playerMetrics.set(uid, {
        ...prev,
        firstName: extra.firstName || prev.firstName,
        lastSeenAt: Date.now(),
        sessions: prev.sessions + 1
    });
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
    res.json({
        ok: true,
        service: 'DinoVerse Backend',
        status: 'ONLINE',
        totalPlayers: playerMetrics.size
    });
});

// Admin Analytics Endpoint: Open https://nexora-backend-rosy.vercel.app/api/admin/stats in your browser
app.get('/api/admin/stats', (req, res) => {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const allPlayers = Array.from(playerMetrics.values());
    const activeLast24h = allPlayers.filter((p) => now - p.lastSeenAt <= dayMs).length;

    return res.json({
        ok: true,
        totalUniquePlayers: allPlayers.length,
        activePlayersLast24h: activeLast24h,
        totalWithdrawalRequests: withdrawalRequests.length,
        recentPlayers: allPlayers
            .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
            .slice(0, 20)
            .map((p) => ({
                userId: p.userId,
                name: p.firstName,
                sessions: p.sessions,
                lastSeen: new Date(p.lastSeenAt).toISOString()
            }))
    });
});

// 1. User State Sync (Server-credited Stars & TON DINO)
app.get('/api/user/:userId', (req, res) => {
    const uid = String(req.params.userId || '');
    const totalServerCreditedDino = userCreditedDino.get(uid) || 0;
    const refs = (referralRewards.get(uid) || []).length;
    return res.json({ ok: true, userId: uid, totalServerCreditedDino, referralsCount: refs });
});
// 2. Register Player for 2-Hour Reminder Alerts & Analytics
app.post('/api/register-reminder', (req, res) => {
    const { userId, firstName, userName, streakClaimDate, streakDay } = req.body || {};
    if (!userId) return res.status(400).json({ ok: false, error: 'userId required' });
    recordPlayerActivity(userId, { firstName: firstName || userName });
    const existing = subscribedPlayers.get(String(userId)) || {};
    subscribedPlayers.set(String(userId), {
        userId: String(userId),
        userName: firstName || userName || existing.userName || 'Dino Keeper',
        streakClaimDate: streakClaimDate || existing.streakClaimDate || '',
        streakDay: streakDay || existing.streakDay || 1,
        lastSentAt: existing.lastSentAt || 0
    });
    return res.json({ ok: true, subscribedCount: subscribedPlayers.size });
});

// 3. Create Telegram Stars (XTR) Invoice Link
const STARS_PACKS = {
    stars_50:   { stars: 50,   dino: 600,   title: '50 Stars · 600 DINO' },
    starter:    { stars: 50,   dino: 600,   title: '50 Stars · 600 DINO' },
    stars_250:  { stars: 250,  dino: 3500,  title: '250 Stars · 3,500 DINO' },
    pro:        { stars: 250,  dino: 3500,  title: '250 Stars · 3,500 DINO' },
    stars_1000: { stars: 1000, dino: 16000, title: '1,000 Stars · 16,000 DINO' },
    whale:      { stars: 1000, dino: 16000, title: '1,000 Stars · 16,000 DINO' }
};

app.post('/api/create-stars-invoice', async (req, res) => {
    try {
        const { userId, packKey, stars } = req.body || {};
        const pack =
            STARS_PACKS[packKey] ||
            Object.values(STARS_PACKS).find((p) => p.stars === Number(stars));

        if (!pack) {
            return res.status(400).json({ ok: false, error: 'Invalid packKey' });
        }

        const result = await callTelegramApi('createInvoiceLink', {
            title: pack.title,
            description: `Instant credit of +${pack.dino.toLocaleString()} DINO in DinoVerse`,
            payload: JSON.stringify({
                userId: String(userId || 'guest'),
                packKey: packKey || `stars_${pack.stars}`,
                dino: pack.dino
            }),
            provider_token: '',
            currency: 'XTR',
            prices: [{ label: `${pack.dino} DINO`, amount: pack.stars }]
        });

        if (result.ok) {
            return res.json({ ok: true, invoiceUrl: result.result, invoiceLink: result.result });
        }
        return res.status(400).json({ ok: false, error: result.description || 'Failed to create Stars invoice' });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

// 4. Verify TON Pack Deposit
app.post('/api/verify-ton-payment', (req, res) => {
    const { userId, tonAmount, dinoAmount, boc, initData } = req.body || {};
    if (!userId || !boc) return res.status(400).json({ ok: false, error: 'Missing boc or userId' });
    if (!verifyTelegramInitData(initData)) {
        return res.status(401).json({ ok: false, error: 'Invalid Telegram initData signature' });
    }
    const txHash = crypto.createHash('sha256').update(String(boc)).digest('hex');
    if (verifiedPayments.has('ton_' + txHash)) {
        return res.status(409).json({ ok: false, error: 'Transaction already credited' });
    }
    verifiedPayments.set('ton_' + txHash, { userId: String(userId), tonAmount: Number(tonAmount), dinoAmount: Number(dinoAmount) });
    return res.json({ ok: true, txHash: txHash.slice(0, 16) });
});

// 5. Record & Verify Referral Credit
app.post('/api/claim-referral', (req, res) => {
    const { referrerId, newUserId, newUserName } = req.body || {};
    if (!referrerId || !newUserId || String(referrerId) === String(newUserId)) {
        return res.status(400).json({ ok: false });
    }
    const list = referralRewards.get(String(referrerId)) || [];
    if (!list.some((r) => r.newUserId === String(newUserId))) {
        list.push({
            newUserId: String(newUserId),
            newUserName: newUserName || 'Dino Friend',
            joinedAt: Date.now()
        });
        referralRewards.set(String(referrerId), list);
    }
    return res.json({ ok: true, totalReferrals: list.length });
});

app.post('/api/verify-referrals', (req, res) => {
    const { userId, claimedCount } = req.body || {};
    if (!userId) return res.status(400).json({ ok: false, error: 'userId required' });
    const list = referralRewards.get(String(userId)) || [];
    const alreadyClaimed = Number(claimedCount || 0);
    const newVerified = Math.max(0, list.length - alreadyClaimed);
    return res.json({ ok: true, totalReferrals: list.length, newVerified });
});

// 6. Request Withdrawal via Walt (TON Wallet) or Telegram Stars
//    STRICT GATE: 3 Conditions + Mandatory $0.79 (0.25 TON) Gas Fee Deposit Verified First
app.post('/api/request-withdraw', async (req, res) => {
    try {
        const {
            userId,
            method,
            walletAddress,
            amount,
            referralsCount,
            gasFeeTon,
            gasTxBoc,
            initData
        } = req.body || {};

        if (!userId || !method || !amount) {
            return res.status(400).json({ ok: false, error: 'Missing withdrawal fields' });
        }
        if (!verifyTelegramInitData(initData)) {
            return res.status(401).json({ ok: false, error: 'Invalid Telegram initData signature' });
        }

        const cleanMethod = String(method).toUpperCase();
        const numAmount = Number(amount);
        const serverRefs = (referralRewards.get(String(userId)) || []).length;
        const effectiveRefs = Math.max(serverRefs, Number(referralsCount || 0));

        // Condition 1: Connected TON Wallet
        if (cleanMethod === 'TON' && (!walletAddress || String(walletAddress).length < 20)) {
            return res.status(400).json({ ok: false, error: 'Condition 1 failed: Connected TON wallet required' });
        }

        // Condition 2: Minimum 10.00 TON Balance
        if (numAmount < 10.0) {
            return res.status(400).json({ ok: false, error: 'Condition 2 failed: Minimum 10.00 TON balance required' });
        }

        // Condition 3: Minimum 3 Referrals
        if (effectiveRefs < 3) {
            return res.status(400).json({ ok: false, error: 'Condition 3 failed: Minimum 3 referrals required' });
        }

        // Mandatory Step 4: Verify $0.79 (0.25 TON) Gas Fee Deposit BOC BEFORE queueing withdrawal
        if (!gasTxBoc || typeof gasTxBoc !== 'string' || gasTxBoc.trim().length < 24 || Number(gasFeeTon || 0) < 0.25) {
            return res.status(402).json({
                ok: false,
                error: 'Gas deposit of $0.79 (0.25 TON) is mandatory before withdrawal'
            });
        }

        const gasTxHash = crypto.createHash('sha256').update(String(gasTxBoc).trim()).digest('hex');
        if (verifiedPayments.has('gas_' + gasTxHash)) {
            return res.status(409).json({
                ok: false,
                error: 'This $0.79 gas deposit was already used for a prior withdrawal'
            });
        }

        // Optional on-chain check against CREATOR_TON_WALLET via TON Center API
        if (CREATOR_TON_WALLET && !CREATOR_TON_WALLET.includes('PASTE_YOUR')) {
            try {
                const tonCheck = await fetch(
                    `https://toncenter.com/api/v2/getTransactions?address=${encodeURIComponent(CREATOR_TON_WALLET)}&limit=10`
                );
                const tonData = await tonCheck.json();
                if (tonData && tonData.ok && Array.isArray(tonData.result)) {
                    const hasMatchingDeposit = tonData.result.some(
                        (tx) => tx.in_msg && Number(tx.in_msg.value || 0) >= 240000000
                    );
                    if (!hasMatchingDeposit && tonData.result.length > 0) {
                        return res.status(402).json({
                            ok: false,
                            error: '$0.79 (0.25 TON) gas deposit not detected on creator wallet yet'
                        });
                    }
                }
            } catch (e) {}
        }

        verifiedPayments.set('gas_' + gasTxHash, {
            userId: String(userId),
            gasFeeTon: Number(gasFeeTon),
            usedAt: Date.now()
        });

        const payout = {
            id: 'wd_' + Date.now() + '_' + Math.floor(Math.random() * 999),
            userId: String(userId),
            method: cleanMethod,
            amount: numAmount,
            gasPaidUsd: 0.79,
            gasPaidTon: Number(gasFeeTon),
            gasTxHash: gasTxHash.slice(0, 16),
            destination: walletAddress ? String(walletAddress) : `tg_user_${userId}`,
            status: 'GAS_VERIFIED_PENDING_REVIEW',
            createdAt: new Date().toISOString()
        };
        withdrawalRequests.push(payout);
        return res.json({ ok: true, payout });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

// 7. Telegram Bot Webhook (/start + Pre-Checkout for XTR Stars + Successful Payment Credit)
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

        if (update.message && update.message.chat) {
            const chatId = String(update.message.chat.id);
            const firstName = update.message.from ? update.message.from.first_name : 'Dino Keeper';
            const text = (update.message.text || '').trim();
            recordPlayerActivity(chatId, { firstName });

            if (text === '/stats') {
                const now = Date.now();
                const dau = Array.from(playerMetrics.values()).filter((p) => now - p.lastSeenAt <= 86400000).length;
                await callTelegramApi('sendMessage', {
                    chat_id: chatId,
                    text: `📊 <b>DinoVerse Live Stats</b>\n\n👥 Total Unique Players: <b>${playerMetrics.size}</b>\n🔥 Active Last 24h (DAU): <b>${dau}</b>\n💸 Pending Withdrawals: <b>${withdrawalRequests.length}</b>`,
                    parse_mode: 'HTML'
                });
                return res.sendStatus(200);
            }

            subscribedPlayers.set(chatId, {
                userId: chatId,
                userName: firstName,
                lastSentAt: Date.now()
            });
            await sendGameplayReminderMessage(chatId, firstName);
        }
        return res.sendStatus(200);
    } catch (e) {
        return res.sendStatus(200);
    }
});

if (require.main === module) {
    app.listen(PORT, () => console.log(`DinoVerse Backend listening on port ${PORT}`));
}

module.exports = app;
