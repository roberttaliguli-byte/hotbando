'use strict';

/**
 * Zero-dependency A4 PDF 1.4 generator for HotBando admin voucher batches.
 * Produces printable 2x6 (12 vouchers/page) cut-out voucher cards without
 * requiring native binaries or headless Chrome inside the Alpine container.
 */

function toAsciiPdfText(value, maxLen = 48) {
    const clean = String(value == null ? '' : value)
        .replace(/[^\x20-\x7E]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const sliced = clean.length > maxLen ? `${clean.slice(0, Math.max(0, maxLen - 3))}...` : clean;
    return sliced
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');
}

function formatDurationLabel(hoursRaw) {
    const h = Number(hoursRaw || 0);
    if (!Number.isFinite(h) || h <= 0) return 'Standard';
    if (h % 720 === 0 && h >= 720) return `${h / 720} Month${h / 720 > 1 ? 's' : ''}`;
    if (h % 168 === 0 && h >= 168) return `${h / 168} Week${h / 168 > 1 ? 's' : ''}`;
    if (h >= 24 && h % 24 === 0) return `${h / 24} Day${h / 24 > 1 ? 's' : ''}`;
    return `${h} Hour${h > 1 ? 's' : ''}`;
}

function formatDateLabel(raw) {
    if (!raw) return 'N/A';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return String(raw).slice(0, 10);
    return d.toISOString().slice(0, 10);
}

function generateVoucherBatchPdf({ batchInfo = {}, vouchers = [] } = {}) {
    const pageWidth = 595.28;   // A4 portrait points
    const pageHeight = 841.89;
    const marginX = 34;
    const headerTop = 804;
    const cols = 2;
    const rows = 6;
    const perPage = cols * rows;
    const colGap = 16;
    const rowGap = 12;
    const cardW = (pageWidth - marginX * 2 - colGap) / cols;
    const cardH = 104;
    const startY = 720; // top of first card row

    const safeList = Array.isArray(vouchers) ? vouchers : [];
    const totalPages = Math.max(1, Math.ceil(safeList.length / perPage));
    const batchName = toAsciiPdfText(batchInfo.batch_name || 'VOUCHER-BATCH', 36);
    const issuedTo = toAsciiPdfText(batchInfo.issued_to || 'HotBando Distributor', 36);
    const totalValue = Number(batchInfo.total_value || 0).toLocaleString('en-US');
    const createdDate = formatDateLabel(batchInfo.created_at || new Date());

    const pageStreams = [];
    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
        const cmds = [];
        // Brand bar & page header
        cmds.push('0.98 0.48 0.19 rg');
        cmds.push(`${marginX.toFixed(2)} ${(headerTop - 4).toFixed(2)} 6 24 re f`);
        cmds.push('0.08 0.08 0.12 rg');
        cmds.push(`BT /F2 15 Tf ${(marginX + 14).toFixed(2)} ${(headerTop + 8).toFixed(2)} Td (HOTBANDO WIFI VOUCHERS) Tj ET`);
        cmds.push('0.35 0.37 0.42 rg');
        cmds.push(`BT /F1 9 Tf ${(marginX + 14).toFixed(2)} ${(headerTop - 6).toFixed(2)} Td (Batch: ${batchName}  |  Issued To: ${issuedTo}  |  Date: ${createdDate}) Tj ET`);
        cmds.push(`BT /F1 9 Tf ${(pageWidth - marginX - 155).toFixed(2)} ${(headerTop + 8).toFixed(2)} Td (Total: ${safeList.length}  |  TSh ${toAsciiPdfText(totalValue, 18)}  |  Page ${pageIdx + 1}/${totalPages}) Tj ET`);
        cmds.push('0.85 0.86 0.89 RG 0.7 w');
        cmds.push(`${marginX.toFixed(2)} ${(headerTop - 16).toFixed(2)} m ${(pageWidth - marginX).toFixed(2)} ${(headerTop - 16).toFixed(2)} l S`);

        const slice = safeList.slice(pageIdx * perPage, (pageIdx + 1) * perPage);
        if (slice.length === 0) {
            cmds.push('0.35 0.37 0.42 rg');
            cmds.push(`BT /F1 11 Tf ${marginX.toFixed(2)} ${(startY - 40).toFixed(2)} Td (No vouchers recorded in this batch.) Tj ET`);
        }

        slice.forEach((v, idx) => {
            const col = idx % cols;
            const row = Math.floor(idx / cols);
            const x = marginX + col * (cardW + colGap);
            const yTop = startY - row * (cardH + rowGap);
            const y = yTop - cardH;

            // Card border + orange top accent
            cmds.push('0.82 0.84 0.88 RG 0.8 w [3 2] 0 d');
            cmds.push(`${x.toFixed(2)} ${y.toFixed(2)} ${cardW.toFixed(2)} ${cardH.toFixed(2)} re S`);
            cmds.push('[] 0 d');
            cmds.push('1 0.48 0.19 rg');
            cmds.push(`${x.toFixed(2)} ${(yTop - 5).toFixed(2)} ${cardW.toFixed(2)} 5 re f`);

            const pkgName = toAsciiPdfText(v.package_name || 'HotBando Bundle', 24);
            const durText = toAsciiPdfText(formatDurationLabel(v.duration_hours), 16);
            const priceText = toAsciiPdfText(`TSh ${Number(v.price || 0).toLocaleString('en-US')}`, 18);
            const codeText = toAsciiPdfText(v.voucher_code || '', 26);
            const expText = toAsciiPdfText(formatDateLabel(v.expires_at), 14);
            const statusText = v.is_used ? 'REDEEMED' : 'ACTIVE';

            cmds.push('0.10 0.10 0.14 rg');
            cmds.push(`BT /F2 9 Tf ${(x + 10).toFixed(2)} ${(yTop - 19).toFixed(2)} Td (${pkgName}  -  ${durText}) Tj ET`);
            cmds.push('0.98 0.45 0.12 rg');
            cmds.push(`BT /F2 9 Tf ${(x + cardW - 76).toFixed(2)} ${(yTop - 19).toFixed(2)} Td (${priceText}) Tj ET`);

            // Voucher code highlight box
            cmds.push('0.96 0.97 0.98 rg');
            cmds.push(`${(x + 10).toFixed(2)} ${(y + 38).toFixed(2)} ${(cardW - 20).toFixed(2)} 30 re f`);
            cmds.push('0.85 0.87 0.91 RG 0.6 w');
            cmds.push(`${(x + 10).toFixed(2)} ${(y + 38).toFixed(2)} ${(cardW - 20).toFixed(2)} 30 re S`);
            cmds.push('0.06 0.06 0.10 rg');
            cmds.push(`BT /F3 14 Tf ${(x + 18).toFixed(2)} ${(y + 48).toFixed(2)} Td (${codeText}) Tj ET`);

            // Footer details
            cmds.push('0.35 0.37 0.42 rg');
            cmds.push(`BT /F1 7.5 Tf ${(x + 10).toFixed(2)} ${(y + 23).toFixed(2)} Td (1. Connect to HotBando WiFi  2. Enter Voucher Code -> Redeem) Tj ET`);
            cmds.push(`BT /F1 7.5 Tf ${(x + 10).toFixed(2)} ${(y + 11).toFixed(2)} Td (Status: ${statusText}   Expires: ${expText}) Tj ET`);
        });

        pageStreams.push(cmds.join('\n'));
    }

    // Object numbering:
    // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, 5: F3 Courier-Bold
    // Then 2 objects per page: (6 + 2*i) Page, (6 + 2*i + 1) Content stream
    const objects = [];
    const pageObjectIds = pageStreams.map((_, idx) => 6 + idx * 2);

    objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
    objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageObjectIds.length} >>\nendobj\n`;
    objects[3] = '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n';
    objects[4] = '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n';
    objects[5] = '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n';

    pageStreams.forEach((streamText, idx) => {
        const pageObjId = 6 + idx * 2;
        const streamObjId = pageObjId + 1;
        const streamBuf = Buffer.from(streamText, 'utf8');
        objects[pageObjId] =
            `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
            `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${streamObjId} 0 R >>\nendobj\n`;
        objects[streamObjId] =
            `${streamObjId} 0 obj\n<< /Length ${streamBuf.length} >>\nstream\n${streamText}\nendstream\nendobj\n`;
    });

    const parts = ['%PDF-1.4\n'];
    const offsets = [0];
    let cursor = Buffer.byteLength(parts[0], 'utf8');

    for (let id = 1; id < objects.length; id++) {
        offsets[id] = cursor;
        parts.push(objects[id]);
        cursor += Buffer.byteLength(objects[id], 'utf8');
    }

    const xrefOffset = cursor;
    const xrefLines = [`xref\n0 ${objects.length}\n0000000000 65535 f \n`];
    for (let id = 1; id < objects.length; id++) {
        xrefLines.push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
    }
    const trailer = `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    parts.push(xrefLines.join(''), trailer);
    return Buffer.from(parts.join(''), 'utf8');
}

module.exports = {
    generateVoucherBatchPdf,
    formatDurationLabel
};
