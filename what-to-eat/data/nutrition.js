// 构建期预计算结果（tools/build-nutrition.mjs 生成）。
// 目前为空 = 未预计算，运行时自动回退到在线 AI / 本地估算。
// 跑完批量脚本后，本文件会变成 { v:1, items:{ "菜品id": { items:[{name,g}], agree, of, at } } }。
window.NUTRI_PRE = { v: 1, items: {} };
