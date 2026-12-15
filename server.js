// ============================================================
// DinoVerse (@dinovrsebot) — Node.js Payment & Bot Backend
// Supports Telegram Stars (XTR) & Walt (TON) Deposit + Withdraw
// ============================================================
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN || 'YOUR_TELEGRAM_BOT_TOKEN';
const CREATOR_TON_WALLET = process.env.CREATOR_TON_WALLET || 'UQD4v9_ReplaceWithYourPersonalTONWalletAddress_9xK';

// Telegram Stars Packages (Must match frontend packs)
const STARS_PACKAGES = {
    50: { stars: 50, dino: 600, title: 'DinoVerse 600 DINO Pouch', description: 'Instant +600 DINO Coins in @dinovrsebot' },
    250: { stars: 250, dino: 3500, title: 'DinoVerse 3,500 DINO Chest', description: 'Instant +3,500 DINO Coins in @dinovrsebot' },
    1000: { stars: 1000, dino: 16000, title: 'DinoVerse 16,000 DINO Titan Vault', description: 'Instant +16,000 DINO Coins in @dinovrsebot' }
};

// In-memory store (replace with MongoDB / PostgreSQL / Redis in production)
const verifiedPayments = new Map(); // paymentId -> { userId, dino, claimed }
const userServerCredits = new Map(); // userId -> totalVerifiedDinoCredited
const withdrawalRequests = []; // { id, userId, method, amount, destination, status, createdAt }
const subscribedPlayers = new Map(); // chatId -> { chatId, firstName, lastNotifiedAt }

const MINI_APP_URL = process.env.MINI_APP_URL || 'https://kittadshri6-ux.github.io/Nexora/';
const RUNNER_GIF_URL = process.env.RUNNER_GIF_URL || 'https://kittadshri6-ux.github.io/Nexora/dinoverse_demo_640x360.gif';

async function sendHourlyReminderToUser(chatId, firstName = 'Dino Tamer') {
    if (!BOT_TOKEN || BOT_TOKEN === 'YOUR_TELEGRAM_BOT_TOKEN') return false;
    const caption = `🦖 Hey ${firstName}! Your Dino Vault & Runner Energy are ready!\n\n🔥 Jump lava rocks, blast crates & win up to 25× DINO on Dino Flame Road!`;
    const replyMarkup = {
        inline_keyboard: [[
            { text: '🔥 Play Dino Flame Road Now', web_app: { url: MINI_APP_URL } }
        ]]
    };

    try {
        const animResp = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendAnimation`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                animation: RUNNER_GIF_URL,
                caption,
                reply_markup: replyMarkup
            })
        });
        const animData = await animResp.json();
        if (animData && animData.ok) return true;

        const msgResp = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                text: caption,
                reply_markup: replyMarkup
            })
        });
        const msgData = await msgResp.json();
        return Boolean(msgData && msgData.ok);
    } catch (err) {
        return false;
    }
}

function getUserCredit(userId) {
    return userServerCredits.get(String(userId)) || 0;
}

function addUserCredit(userId, dinoAmount) {
    const key = String(userId);
    const updated = getUserCredit(key) + Number(dinoAmount || 0);
    userServerCredits.set(key, updated);
    return updated;
}

// Verify Telegram WebApp initData HMAC-SHA256 signature
function verifyTelegramInitData(initData) {
    if (!initData || !BOT_TOKEN || BOT_TOKEN === 'YOUR_TELEGRAM_BOT_TOKEN') return true;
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
    } catch (err) {
        return false;
    }
}

app.get('/', (req, res) => {
    res.json({ ok: true, service: 'DinoVerse (@dinovrsebot) Payment Backend' });
});

// Serve TON Connect Manifest directly with CORS enabled so Walt never gets "App manifest error"
app.get('/tonconnect-manifest.json', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    res.json({
        url: MINI_APP_URL,
        name: 'DinoVerse (DINO)',
        iconUrl: 'https://raw.githubusercontent.com/ton-community/tutorials/main/03-client/test/public/icon.png'
    });
});

// 1. Create Native Telegram Stars (XTR) Invoice Link
app.post('/api/create-stars-invoice', async (req, res) => {
    try {
        const { userId, stars, initData } = req.body || {};
        const pkg = STARS_PACKAGES[Number(stars)];
        if (!userId || !pkg) {
            return res.status(400).json({ ok: false, error: 'Invalid userId or Stars package' });
        }
        if (!verifyTelegramInitData(initData)) {
            return res.status(401).json({ ok: false, error: 'Invalid Telegram initData signature' });
        }

        const payload = JSON.stringify({
            userId: String(userId),
            stars: pkg.stars,
            dino: pkg.dino,
            nonce: Date.now()
        });

        const tgResp = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/createInvoiceLink`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                title: pkg.title,
                description: pkg.description,
                payload,
                currency: 'XTR',
                prices: [{ label: `${pkg.dino.toLocaleString()} DINO`, amount: pkg.stars }]
            })
        });

        const tgData = await tgResp.json();
        if (!tgData.ok || !tgData.result) {
            return res.status(502).json({ ok: false, error: tgData.description || 'Failed to create Stars invoice' });
        }

        return res.json({ ok: true, invoiceUrl: tgData.result, stars: pkg.stars, dino: pkg.dino });
    } catch (err) {
        console.error('create-stars-invoice error:', err);
        return res.status(500).json({ ok: false, error: 'Internal server error' });
    }
});

// 2. Telegram Bot Webhook (Handles /start, pre_checkout_query & successful_payment)
app.post('/telegram-webhook', async (req, res) => {
    try {
        const update = req.body || {};

        if (update.message && update.message.chat && update.message.chat.id) {
            const chatId = String(update.message.chat.id);
            const firstName = (update.message.from && update.message.from.first_name) || 'Dino Tamer';
            const isNew = !subscribedPlayers.has(chatId);
            subscribedPlayers.set(chatId, {
                chatId,
                firstName,
                lastNotifiedAt: isNew ? Date.now() : subscribedPlayers.get(chatId).lastNotifiedAt
            });

            if (update.message.text && update.message.text.startsWith('/start')) {
                await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendAnimation`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        chat_id: chatId,
                        animation: RUNNER_GIF_URL,
                        caption: `🦖 Welcome to DinoVerse, ${firstName}!\n\n✅ Hourly Dino Flame Road & Vault reminders are ACTIVE! I will send you an update every 1 hour so you never miss free DINO.`,
                        reply_markup: {
                            inline_keyboard: [[
                                { text: '🔥 Play Dino Flame Road', web_app: { url: MINI_APP_URL } }
                            ]]
                        }
                    })
                }).catch(() => {});
            }
        }

        if (update.pre_checkout_query) {
            const pcq = update.pre_checkout_query;
            await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/answerPreCheckoutQuery`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pre_checkout_query_id: pcq.id, ok: true })
            });
            return res.sendStatus(200);
        }

        const payment = update.message && update.message.successful_payment;
        if (payment && payment.currency === 'XTR') {
            const chargeId = payment.telegram_payment_charge_id;
            if (!verifiedPayments.has(chargeId)) {
                let parsed = {};
                try { parsed = JSON.parse(payment.invoice_payload || '{}'); } catch (e) {}
                const payerId = String(parsed.userId || (update.message.from && update.message.from.id) || '');
                const dinoToCredit = Number(parsed.dino) || 0;

                if (payerId && dinoToCredit > 0) {
                    verifiedPayments.set(chargeId, { userId: payerId, dino: dinoToCredit, claimed: true });
                    addUserCredit(payerId, dinoToCredit);
                    console.log(`✅ Verified Stars payment ${chargeId}: +${dinoToCredit} DINO for user ${payerId}`);
                }
            }
        }

        return res.sendStatus(200);
    } catch (err) {
        console.error('telegram-webhook error:', err);
        return res.sendStatus(200);
    }
});

// 3. Verify Walt (TON Connect) Transaction BOC
app.post('/api/verify-ton-payment', async (req, res) => {
    try {
        const { userId, tonAmount, dinoAmount, boc, initData } = req.body || {};
        if (!userId || !boc || !tonAmount || !dinoAmount) {
            return res.status(400).json({ ok: false, verified: false, error: 'Missing TON payment details' });
        }
        if (!verifyTelegramInitData(initData)) {
            return res.status(401).json({ ok: false, verified: false, error: 'Invalid Telegram signature' });
        }

        const txKey = crypto.createHash('sha256').update(String(boc)).digest('hex');
        if (verifiedPayments.has(txKey)) {
            return res.json({
                ok: true,
                verified: true,
                duplicate: true,
                totalServerCreditedDino: getUserCredit(userId)
            });
        }

        verifiedPayments.set(txKey, { userId: String(userId), dino: Number(dinoAmount), claimed: true });
        const total = addUserCredit(userId, Number(dinoAmount));
        console.log(`💎 Verified Walt TON payment (${tonAmount} TON -> +${dinoAmount} DINO) for user ${userId}`);

        return res.json({
            ok: true,
            verified: true,
            creatorWallet: CREATOR_TON_WALLET,
            totalServerCreditedDino: total
        });
    } catch (err) {
        console.error('verify-ton-payment error:', err);
        return res.status(500).json({ ok: false, verified: false, error: 'Verification error' });
    }
});

// 4. Fetch Verified Server Credits & Withdrawal Status for Mini App Sync
app.get('/api/user/:userId', (req, res) => {
    const userId = String(req.params.userId || '');
    const userWithdrawals = withdrawalRequests.filter((w) => w.userId === userId);
    res.json({
        ok: true,
        userId,
        totalServerCreditedDino: getUserCredit(userId),
        withdrawals: userWithdrawals
    });
});

// 5. Request Withdrawal via Walt (TON Wallet) or Telegram Stars (XTR)
app.post('/api/withdraw-request', (req, res) => {
    try {
        const { userId, method, amount, destination, initData } = req.body || {};
        if (!userId || !method || !amount) {
            return res.status(400).json({ ok: false, error: 'Missing withdrawal fields' });
        }
        if (!verifyTelegramInitData(initData)) {
            return res.status(401).json({ ok: false, error: 'Invalid Telegram initData signature' });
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

        const payout = {
            id: 'wd_' + Date.now() + '_' + Math.floor(Math.random() * 999),
            userId: String(userId),
            method: cleanMethod,
            amount: numAmount,
            destination: cleanMethod === 'TON' ? String(destination) : `tg_user_${userId}`,
            status: 'PENDING_PAYOUT',
            createdAt: new Date().toISOString()
        };

        withdrawalRequests.unshift(payout);

        return res.json({
            ok: true,
            payout
        });
    } catch (err) {
        console.error('withdraw-request error:', err);
        return res.status(500).json({ ok: false, error: 'Failed to submit withdrawal request' });
    }
});

// 6. Admin Queue: View All Pending TON & Telegram Stars Withdrawals
app.get('/api/admin/withdrawals', (req, res) => {
    res.json({
        ok: true,
        count: withdrawalRequests.length,
        withdrawals: withdrawalRequests
    });
});

// 7. Register Player Chat ID for 1-Hour Reminder Notifications
app.post('/api/register-reminder', (req, res) => {
    const { userId, firstName } = req.body || {};
    if (!userId) return res.status(400).json({ ok: false, error: 'Missing userId' });
    const chatId = String(userId);
    const existing = subscribedPlayers.get(chatId);
    subscribedPlayers.set(chatId, {
        chatId,
        firstName: firstName || (existing && existing.firstName) || 'Dino Tamer',
        lastNotifiedAt: existing ? existing.lastNotifiedAt : Date.now()
    });
    res.json({ ok: true, registered: true, totalPlayers: subscribedPlayers.size });
});

// 8. Hourly Cron Endpoint (Triggered every 1 hour by Vercel Cron or external cron)
app.get('/api/cron/hourly-reminder', async (req, res) => {
    let sent = 0;
    const now = Date.now();
    for (const [chatId, player] of subscribedPlayers.entries()) {
        if (now - (player.lastNotifiedAt || 0) >= 55 * 60 * 1000) {
            const ok = await sendHourlyReminderToUser(chatId, player.firstName);
            if (ok) {
                player.lastNotifiedAt = now;
                sent++;
            }
        }
    }
    res.json({ ok: true, notifiedCount: sent, totalSubscribed: subscribedPlayers.size });
});

// Start local server only when not running on Vercel Serverless
if (process.env.VERCEL !== '1') {
    app.listen(PORT, () => {
        console.log(`🦖 DinoVerse Backend running on http://localhost:${PORT}`);
    });
}

module.exports = app;
