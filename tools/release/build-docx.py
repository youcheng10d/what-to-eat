# -*- coding: utf-8 -*-
import re, sys, pathlib, datetime
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.section import WD_SECTION
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
from PIL import Image

MD = pathlib.Path(sys.argv[1])
OUT = pathlib.Path(sys.argv[2])
BASE = MD.parent

doc = Document()

# ---------- metadata ----------
cp = doc.core_properties
cp.title = '吃嘛 · 技术文档（作品介绍文档）'
cp.subject = '第九届传智杯 AI 创新应用挑战赛 · 技术文档（v2.6.3）'
cp.author = '吃嘛（What to Eat）'
cp.last_modified_by = '吃嘛（What to Eat）'
cp.keywords = '吃嘛; 食堂推荐; Vibe Coding; 技术文档; 作品介绍文档; v2.6.3'
cp.comments = '赛道详情 2.3 称「技术文档」（PDF，不超过 30 页），提交表单称「作品介绍文档」，为同一份文档。'
cp.created = datetime.datetime(2026, 12, 24, 15, 0, 0)
cp.modified = datetime.datetime(2026, 12, 24, 15, 0, 0)
cp.last_printed = datetime.datetime(2026, 12, 24, 15, 0, 0)
cp.revision = 1

# ---------- page setup ----------
sec = doc.sections[0]
sec.page_width, sec.page_height = Cm(21.0), Cm(29.7)
sec.left_margin = sec.right_margin = Cm(2.6)
sec.top_margin = sec.bottom_margin = Cm(2.4)

# ---------- base style ----------
st = doc.styles['Normal']
st.font.name = '宋体'
st.font.size = Pt(12)
st.element.rPr.rFonts.set(qn('w:eastAsia'), '宋体')
st.paragraph_format.space_after = Pt(3)
st.paragraph_format.line_spacing = 1.25

def set_font(run, name='宋体', size=12, bold=None, color=None, italic=None):
    run.font.name = name
    run.font.size = Pt(size)
    rPr = run._element.get_or_add_rPr()
    rFonts = rPr.find(qn('w:rFonts'))
    if rFonts is None:
        rFonts = OxmlElement('w:rFonts'); rPr.append(rFonts)
    rFonts.set(qn('w:eastAsia'), name)
    rFonts.set(qn('w:ascii'), name if name in ('宋体','黑体','楷体') else 'Consolas')
    rFonts.set(qn('w:hAnsi'), name if name in ('宋体','黑体','楷体') else 'Consolas')
    if bold is not None: run.bold = bold
    if italic is not None: run.italic = italic
    if color is not None: run.font.color.rgb = RGBColor.from_string(color)

def shade(el, fill):
    shd = OxmlElement('w:shd')
    shd.set(qn('w:val'), 'clear'); shd.set(qn('w:color'), 'auto'); shd.set(qn('w:fill'), fill)
    el.append(shd)

def para_border(p, side='bottom', sz=6, color='BFBFBF'):
    pPr = p._p.get_or_add_pPr()
    pbdr = pPr.find(qn('w:pBdr'))
    if pbdr is None:
        pbdr = OxmlElement('w:pBdr'); pPr.append(pbdr)
    b = OxmlElement(f'w:{side}')
    b.set(qn('w:val'), 'single'); b.set(qn('w:sz'), str(sz)); b.set(qn('w:space'), '4'); b.set(qn('w:color'), color)
    pbdr.append(b)

INLINE_RE = re.compile(r'(\*\*.+?\*\*|`[^`]+`|<https?://[^>]+>)')

def add_inline(p, text, size=12, base_bold=False, color=None, font='宋体'):
    text = re.sub(r'\s{2,}$', '', text)
    for tok in INLINE_RE.split(text):
        if not tok: continue
        if tok.startswith('**') and tok.endswith('**'):
            r = p.add_run(tok[2:-2]); set_font(r, font, size, bold=True, color=color)
        elif tok.startswith('`') and tok.endswith('`'):
            r = p.add_run(tok[1:-1]); set_font(r, 'Consolas', max(size-2.5, 8.5), bold=base_bold, color='9C2A00')
        elif tok.startswith('<http'):
            r = p.add_run(tok[1:-1]); set_font(r, 'Consolas', max(size-1.5, 9), bold=base_bold, color='1F4E79')
        else:
            r = p.add_run(tok); set_font(r, font, size, bold=base_bold, color=color)

def add_heading(text, level):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.keep_with_next = True
    if level == 1:
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        pf.space_before = Pt(0); pf.space_after = Pt(6)
        r = p.add_run(text); set_font(r, '黑体', 22, bold=True, color='1A1A1A')
    elif level == 2:
        pf.space_before = Pt(16); pf.space_after = Pt(6)
        r = p.add_run(text); set_font(r, '黑体', 15, bold=True, color='1A1A1A')
        para_border(p, 'bottom', sz=6, color='D9D9D9')
    elif level == 3:
        pf.space_before = Pt(11); pf.space_after = Pt(4)
        r = p.add_run(text); set_font(r, '黑体', 12.5, bold=True, color='1A1A1A')
    else:
        pf.space_before = Pt(8); pf.space_after = Pt(3)
        r = p.add_run(text); set_font(r, '黑体', 11.5, bold=True, color='333333')
    return p

def add_hr():
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(2); p.paragraph_format.space_after = Pt(6)
    para_border(p, 'bottom', sz=6, color='D0D0D0')

def add_body(text, bold_line=False):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    if bold_line:
        pf.space_before = Pt(8); pf.space_after = Pt(3)
        add_inline(p, text.strip().strip('*'), size=12, base_bold=True, font='黑体')
    else:
        pf.first_line_indent = Pt(24)
        pf.space_after = Pt(4)
        add_inline(p, text)
    return p

def add_list_item(text, marker='•', num=None):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.left_indent = Pt(24)
    pf.first_line_indent = Pt(-18)
    pf.space_after = Pt(2)
    r = p.add_run(f'{num}. ' if num is not None else f'{marker} ')
    set_font(r, '宋体', 12)
    add_inline(p, text)
    return p

def add_quote(text):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.left_indent = Pt(18); pf.right_indent = Pt(8)
    pf.space_before = Pt(4); pf.space_after = Pt(6)
    pPr = p._p.get_or_add_pPr()
    shade(pPr, 'F7F4EF')
    para_border(p, 'left', sz=18, color='D97706')
    add_inline(p, text, size=10.5, color='595959')
    return p

def add_code(lines):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.left_indent = Pt(12); pf.space_before = Pt(4); pf.space_after = Pt(8)
    pf.line_spacing = 1.0
    shade(p._p.get_or_add_pPr(), 'F5F5F5')
    for i, ln in enumerate(lines):
        r = p.add_run(ln.replace('\t', '    '))
        set_font(r, 'Consolas', 9, color='333333')
        if i < len(lines) - 1:
            r.add_break()
    return p

def set_cell_bg(cell, fill):
    tcPr = cell._tc.get_or_add_tcPr()
    shade(tcPr, fill)

def set_repeat_header(row):
    trPr = row._tr.get_or_add_trPr()
    el = OxmlElement('w:tblHeader'); el.set(qn('w:val'), 'true'); trPr.append(el)

def set_cell_margins(table, top=60, bottom=60, left=100, right=100):
    tblPr = table._tbl.tblPr
    mar = OxmlElement('w:tblCellMar')
    for k, v in (('top', top), ('left', left), ('bottom', bottom), ('right', right)):
        e = OxmlElement(f'w:{k}'); e.set(qn('w:w'), str(v)); e.set(qn('w:type'), 'dxa'); mar.append(e)
    tblPr.append(mar)

def add_table(rows):
    ncol = max(len(r) for r in rows)
    rows = [r + [''] * (ncol - len(r)) for r in rows]
    t = doc.add_table(rows=len(rows), cols=ncol)
    t.style = doc.styles['Table Grid']
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = True
    set_cell_margins(t)
    # column widths by content length
    total = 15.8
    weights = []
    for c in range(ncol):
        mx = max(len(re.sub(r'[`*]', '', rows[i][c])) for i in range(len(rows)))
        weights.append(min(max(mx, 11 if ncol >= 3 else 6), 46))
    if ncol == 2:
        weights = [min(max(weights[0], 12), 28), 100 - min(max(weights[0], 12), 28)]
    s = sum(weights)
    widths = [total * w / s for w in weights]
    for ri, row in enumerate(rows):
        for ci, txt in enumerate(row):
            cell = t.cell(ri, ci)
            cell.width = Cm(widths[ci])
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.15
            add_inline(p, txt, size=10.5, base_bold=(ri == 0))
            if ri == 0:
                set_cell_bg(cell, 'F2F2F2')
    set_repeat_header(t.rows[0])
    for row in t.rows:
        trPr = row._tr.get_or_add_trPr()
        el = OxmlElement('w:cantSplit'); el.set(qn('w:val'), 'true'); trPr.append(el)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)
    return t

def add_figure_row(items):
    # items: list of (img_path, caption, wide_bool)
    wide = any(w for _, _, w in items)
    if wide:
        cols = 1
    else:
        cols = 2
    nrows = (len(items) + cols - 1) // cols
    t = doc.add_table(rows=nrows, cols=cols)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    colw = 15.8 / cols
    for r in range(nrows):
        trPr = t.rows[r]._tr.get_or_add_trPr()
        el = OxmlElement('w:cantSplit'); el.set(qn('w:val'), 'true'); trPr.append(el)
        for c in range(cols):
            cell = t.cell(r, c)
            cell.width = Cm(colw)
            idx = r * cols + c
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_after = Pt(2)
            if idx < len(items):
                ip, cap, is_wide = items[idx]
                with Image.open(ip) as im:
                    iw, ih = im.size
                w = min(14.2, colw - 0.4) if is_wide else min(7.1, colw - 0.6)
                # 限高：长截图按列宽等比放大后会超出页面，图注被挤出并被 Word 裁掉
                max_h_cm = 20.0
                if w * ih / iw > max_h_cm:
                    w = max_h_cm * iw / ih
                run = p.add_run()
                run.add_picture(str(ip), width=Cm(w))
                cp = cell.add_paragraph()
                cp.alignment = WD_ALIGN_PARAGRAPH.CENTER
                cp.paragraph_format.space_after = Pt(6)
                cp.paragraph_format.line_spacing = 1.15
                rr = cp.add_run(cap)
                set_font(rr, '宋体', 9, color='595959')

def add_footer_pagenum():
    p = sec.footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run(); set_font(r, '宋体', 9, color='808080')
    fld = OxmlElement('w:fldSimple'); fld.set(qn('w:instr'), 'PAGE')
    r._element.addnext(fld)

# ---------- parse markdown ----------
raw = MD.read_text(encoding='utf-8').splitlines()
WIDE = {'fig10-ocr.png', 'fig11-repo.png', 'fig14-flash-pro.png', 'readme-hero.png'}
i = 0
pending_figs = []
in_code = False
code_lines = []
num_counter = 0

def flush_figs():
    global pending_figs
    if not pending_figs:
        return
    # 宽图独占一行，竖图两两成行
    row = []
    for it in pending_figs:
        if it[2]:
            if row: add_figure_row(row); row = []
            add_figure_row([it])
        else:
            row.append(it)
            if len(row) == 2:
                add_figure_row(row); row = []
    if row: add_figure_row(row)
    pending_figs = []

while i < len(raw):
    ln = raw[i].rstrip('\n')
    s = ln.strip()
    if s.startswith('```'):
        if not in_code:
            in_code = True; code_lines = []
        else:
            in_code = False
            flush_figs(); add_code(code_lines)
        i += 1; continue
    if in_code:
        code_lines.append(ln); i += 1; continue
    if not s:
        i += 1; continue
    # heading
    m = re.match(r'^(#{1,4})\s+(.*)$', s)
    if m:
        flush_figs()
        add_heading(m.group(2).strip(), len(m.group(1)))
        num_counter = 0
        i += 1; continue
    if s == '---':
        flush_figs(); add_hr(); i += 1; continue
    # image
    m = re.match(r'^!\[[^\]]*\]\(([^)]+)\)$', s)
    if m:
        ip = (BASE / m.group(1)).resolve()
        cap = ''
        if i + 1 < len(raw) and raw[i + 1].strip().startswith('> 图'):
            cap = raw[i + 1].strip()[2:].strip()
            i += 1
        pending_figs.append((ip, cap, ip.name in WIDE))
        i += 1; continue
    flush_figs()
    # table
    if s.startswith('|'):
        tlines = []
        while i < len(raw) and raw[i].strip().startswith('|'):
            tlines.append(raw[i].strip()); i += 1
        rows = []
        for tl in tlines:
            if re.match(r'^\|[\s\-:|]+\|$', tl):
                continue
            cells = [c.strip() for c in tl.strip('|').split('|')]
            rows.append(cells)
        add_table(rows)
        continue
    # quote
    if s.startswith('> '):
        add_quote(s[2:].strip()); i += 1; continue
    # bullets
    if re.match(r'^[-•]\s+', s):
        txt = re.sub(r'^[-•]\s+', '', s)
        add_list_item(txt, marker='•'); i += 1; continue
    # numbered
    m = re.match(r'^(\d+)\.\s+(.*)$', s)
    if m:
        num_counter += 1
        add_list_item(m.group(2), num=m.group(1)); i += 1; continue
    # bold-only line
    if re.match(r'^\*\*[^*]+\*\*$', s):
        add_body(s, bold_line=True); i += 1; continue
    # paragraph: join continuation lines until blank or block marker
    plines = [s]
    i += 1
    while i < len(raw):
        nx = raw[i].strip()
        if not nx or nx.startswith(('#', '|', '>', '```', '- ', '•', '---', '![')) or re.match(r'^\d+\.\s', nx):
            break
        plines.append(nx); i += 1
    add_body(' '.join(plines))

flush_figs()
add_footer_pagenum()
OUT.parent.mkdir(parents=True, exist_ok=True)
doc.save(str(OUT))
print('saved', OUT, OUT.stat().st_size)
