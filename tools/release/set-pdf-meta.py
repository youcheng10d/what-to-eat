# -*- coding: utf-8 -*-
"""把 docx 的文档属性写入导出的 PDF（Word 导出时不会带上标题/作者）。
用法：python tools/release/set-pdf-meta.py <docx> <pdf>
"""
import sys, zipfile, re
import pymupdf

docx_path, pdf_path = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(docx_path) as z:
    core = z.read('docProps/core.xml').decode('utf-8')

def tag(name):
    m = re.search(r'<[^>]*%s[^>]*>(.*?)</[^>]*%s>' % (name, name), core, re.S)
    return m.group(1).strip() if m else ''

doc = pymupdf.open(pdf_path)
meta = doc.metadata or {}
meta.update({
    'title': tag('title'),
    'author': tag('creator'),
    'subject': tag('subject'),
    'keywords': tag('keywords'),
    'creator': '吃嘛（What to Eat）',
})
doc.set_metadata(meta)
doc.saveIncr()
doc.close()
print('pdf metadata updated:', pdf_path)
