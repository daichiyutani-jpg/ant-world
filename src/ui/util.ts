export const fmtMg = (mg: number) => (mg >= 1000 ? `${(mg / 1000).toFixed(mg >= 10000 ? 0 : 1)} g` : `${mg.toFixed(mg >= 10 ? 0 : 1)} mg`);
export const fmtDate = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export const fmtBytes = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`);
export const uid = () => `s${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
export function download(blob: Blob, name: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
export const MODE_LABEL: Record<string, string> = { real: 'リアルモード', observe: '観察モード', survival: 'サバイバルモード' };
export const START_LABEL: Record<string, string> = { queen: '女王アリ1匹から開始', small: '小規模コロニー（約10匹）から開始', established: '中規模コロニー（約100匹）から開始', capture: '野生の女王アリを捕まえて開始', flight: '結婚飛行から開始' };
export const CLIMATE_LABEL: Record<string, string> = { temperate: '温帯', subtropical: '亜熱帯', tropical: '熱帯', desert: '乾燥地帯' };
