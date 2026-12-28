require('dotenv').config();

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  SlashCommandBuilder,
  ChannelType,
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  EmbedBuilder,
  AttachmentBuilder,
  Events,
  MessageFlags
} = require('discord.js');

// ======================================================
// PREMIER INN SUPPORT - Discord.js v14
// Existing commands and support/application behaviour preserved.
// ======================================================

const TOKEN =
  process.env.BOT_TOKEN ||
  process.env.DISCORD_TOKEN ||
  process.env.TOKEN;

const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;
const STAFF_ROLE_ID = process.env.STAFF_ROLE_ID;
const TICKET_CATEGORY_ID = process.env.TICKET_CATEGORY_ID;
const TRANSCRIPT_CHANNEL_ID = process.env.TRANSCRIPT_CHANNEL_ID || '';

// Roblox website verification settings.
const ROBLOX_GROUP_ID = String(process.env.ROBLOX_GROUP_ID || '10043606');
const ROBLOX_OAUTH_CLIENT_ID = process.env.ROBLOX_OAUTH_CLIENT_ID || '';
const ROBLOX_OAUTH_CLIENT_SECRET = process.env.ROBLOX_OAUTH_CLIENT_SECRET || '';
const ROBLOX_REDIRECT_URI = process.env.ROBLOX_REDIRECT_URI || '';
const VERIFY_BASE_URL = (
  process.env.VERIFY_BASE_URL ||
  (ROBLOX_REDIRECT_URI ? new URL(ROBLOX_REDIRECT_URI).origin : '')
).replace(/\/$/, '');
const VERIFY_PORT = Number(process.env.VERIFY_PORT || process.env.PORT || 3000);
const VERIFIED_ROLE_NAME = process.env.VERIFIED_ROLE_NAME || 'Verified';

// /verify is restricted to these four Discord channels.
const VERIFY_CHANNEL_IDS = new Set(
  String(
    process.env.VERIFY_CHANNEL_IDS ||
    '1531129195374186648,1586561458957713489,1586560606453112964,1586558649990389913'
  )
    .split(',')
    .map(id => id.trim())
    .filter(id => /^\d+$/.test(id))
);

const VERIFY_ENABLED = Boolean(
  ROBLOX_OAUTH_CLIENT_ID &&
  ROBLOX_OAUTH_CLIENT_SECRET &&
  ROBLOX_REDIRECT_URI &&
  VERIFY_BASE_URL
);

const REGISTER_COMMANDS =
  String(process.env.REGISTER_COMMANDS || 'true').toLowerCase() === 'true';

if (!TOKEN) {
  console.error('Missing BOT_TOKEN in .env.');
  process.exit(1);
}

if (
  !CLIENT_ID ||
  !GUILD_ID ||
  !STAFF_ROLE_ID ||
  !TICKET_CATEGORY_ID ||
  !/^\d{17,20}$/.test(CLIENT_ID) ||
  !/^\d{17,20}$/.test(GUILD_ID) ||
  !/^\d{17,20}$/.test(STAFF_ROLE_ID) ||
  !/^\d{17,20}$/.test(TICKET_CATEGORY_ID)
) {
  console.error(
    'Check CLIENT_ID, GUILD_ID, STAFF_ROLE_ID and TICKET_CATEGORY_ID in .env. They must be real Discord IDs, not placeholders.'
  );
  process.exit(1);
}

const DATA_FILE = path.join(__dirname, 'tickets.json');
const ROBLOX_LINKS_FILE = path.join(__dirname, 'roblox-links.json');
const verifiedLinks = new Map();
const pendingVerifications = new Map();
const PURPLE = 0x6F2DA8;
const RED = 0xB23A48;
const EPHEMERAL = MessageFlags.Ephemeral;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User]
});

const tickets = new Map();
const applicationSessions = new Map();

// ======================================================
// ROBLOX WEBSITE VERIFICATION
// OAuth proves account ownership; usernames alone are never trusted.
// ======================================================

function loadVerifiedLinks() {
  try {
    if (!fs.existsSync(ROBLOX_LINKS_FILE)) {
      fs.writeFileSync(ROBLOX_LINKS_FILE, '{}', 'utf8');
      return;
    }

    const data = JSON.parse(
      fs.readFileSync(ROBLOX_LINKS_FILE, 'utf8')
    );

    for (const [discordId, record] of Object.entries(data)) {
      verifiedLinks.set(discordId, record);
    }

    console.log(
      `Loaded ${verifiedLinks.size} Roblox verification record(s).`
    );
  } catch (error) {
    console.error('Could not load roblox-links.json:', error);
  }
}

function saveVerifiedLinks() {
  try {
    const tempFile = `${ROBLOX_LINKS_FILE}.tmp`;

    fs.writeFileSync(
      tempFile,
      JSON.stringify(Object.fromEntries(verifiedLinks), null, 2),
      'utf8'
    );

    fs.renameSync(tempFile, ROBLOX_LINKS_FILE);
  } catch (error) {
    console.error('Could not save roblox-links.json:', error);
  }
}

function htmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function verificationPage(title, message, success = false) {
  const colour = success ? '#287d45' : '#6F2DA8';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlEscape(title)}</title><style>body{font-family:Arial,sans-serif;background:#f6f3f9;color:#241b2c;margin:0;display:grid;min-height:100vh;place-items:center}.card{background:#fff;border:1px solid #e5deeb;border-radius:14px;padding:28px;max-width:560px;margin:20px;box-shadow:0 8px 30px #241b2c12}h1{color:${colour};margin-top:0}p{line-height:1.6;overflow-wrap:anywhere}.brand{color:#6F2DA8;font-weight:bold}</style></head><body><main class="card"><p class="brand">✦ Premier Inn Verification</p><h1>${htmlEscape(title)}</h1><p>${htmlEscape(message)}</p><p>You can close this page and return to Discord.</p></main></body></html>`;
}

function sendVerificationPage(
  response,
  status,
  title,
  message,
  success = false
) {
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });

  response.end(verificationPage(title, message, success));
}

function verifyConfigurationProblem() {
  if (!VERIFY_ENABLED) {
    return 'Website verification is not configured yet. Please contact a server administrator.';
  }

  if (!/^\d+$/.test(ROBLOX_GROUP_ID)) {
    return 'The Roblox group ID is invalid. Please contact a server administrator.';
  }

  return null;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(15000)
  });

  const raw = await response.text();
  let data;

  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { raw };
  }

  if (!response.ok) {
    const message =
      data?.message ||
      data?.error_description ||
      data?.error ||
      `HTTP ${response.status}`;

    throw new Error(
      `Request to ${new URL(url).hostname} failed: ${message}`
    );
  }

  return data;
}

async function getRobloxGroupMembership(robloxUserId) {
  const data = await fetchJson(
    `https://groups.roblox.com/v2/users/${encodeURIComponent(robloxUserId)}/groups/roles`
  );

  const memberships = Array.isArray(data.data) ? data.data : [];

  const membership = memberships.find(
    item => String(item?.group?.id) === ROBLOX_GROUP_ID
  );

  if (!membership) return null;

  return {
    groupId: String(membership.group.id),
    groupName: membership.group.name || `Group ${ROBLOX_GROUP_ID}`,
    roleId: String(membership.role?.id || ''),
    roleName: String(membership.role?.name || 'Member'),
    rank: Number.isFinite(Number(membership.role?.rank))
      ? Number(membership.role.rank)
      : null
  };
}
