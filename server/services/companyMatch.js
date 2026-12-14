// Liga uma conversa do WhatsApp a uma empresa cadastrada, pelo número.
// Chave do telefone = DDD + 8 últimos dígitos: ignora o "55" e o nono dígito
// (o WhatsApp às vezes usa o número sem o 9).
const digits = (s) => String(s || '').replace(/\D/g, '');

export const phoneKey = (raw) => {
    let d = digits(raw);
    if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
    if (d.length < 10) return null;
    return d.slice(0, 2) + d.slice(-8);
};

export const companyPhoneKeys = (company) =>
    String(company?.whatsapp || '')
        .split(/[,;/|]|\s{2,}/)
        .map(phoneKey)
        .filter(Boolean);

let cache = { at: 0, rows: [] };
export const invalidateCompanyCache = () => { cache = { at: 0, rows: [] }; };

const loadCompanies = async (db) => {
    if (Date.now() - cache.at < 60_000) return cache.rows;
    const rows = await db.prepare('SELECT id, name, nickname, docNumber, type, email, whatsapp, categories FROM companies').all();
    cache = { at: Date.now(), rows };
    return rows;
};

/** Telefone conhecido de um chat: o próprio id (@c.us) ou o cache de contatos (@lid). */
export async function phoneForChat(db, chatId) {
    if (!chatId) return null;
    if (chatId.endsWith('@c.us')) return chatId.split('@')[0];
    try {
        const row = await db.prepare('SELECT phone_number FROM whatsapp_contacts WHERE contact_id = ?').get(chatId);
        return row?.phone_number || null;
    } catch { return null; }
}

/** Empresa cujo WhatsApp bate com o chat (ou null). */
export async function findCompanyByChat(db, chatId) {
    const phone = await phoneForChat(db, chatId);
    const key = phoneKey(phone);
    if (!key) return null;
    const companies = await loadCompanies(db);
    return companies.find((c) => companyPhoneKeys(c).includes(key)) || null;
}

/** chatId "@c.us" do primeiro número válido da empresa. */
export const companyChatId = (company) => {
    const first = String(company?.whatsapp || '').split(/[,;/|]|\s{2,}/).map(digits).find((d) => d.length >= 10);
    if (!first) return null;
    return `${first.startsWith('55') ? first : '55' + first}@c.us`;
};
