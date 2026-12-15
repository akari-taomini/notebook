import { newId } from './storage.js';

// Re-encode once before saving. Keep the notebook portable without embedding
// full-resolution camera images, metadata, or active content in backups.
export async function makePaper(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片。');
    if (file.size > 16 * 1024 * 1024) throw new Error('图片不能超过 16 MB。');
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const w = image.naturalWidth, h = image.naturalHeight;
        if (!w || !h || w * h > 50000000) throw new Error('请先缩小图片尺寸。');
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 1600 / Math.max(w, h));
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff9ef';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        let src = canvas.toDataURL('image/webp', 0.85);
        if (!src.startsWith('data:image/webp;')) src = canvas.toDataURL('image/jpeg', 0.85);
        if (src.length > 2000000) throw new Error('图片过大，请换一张较小的图片。');
        return { id: 'p-' + newId(), name: file.name.replace(/\.[^.]+$/, '').slice(0, 60) || '自定义纸张', src };
    } catch (error) {
        if (error.name === 'EncodingError') throw new Error('图片无法读取，请换一张试试。');
        throw error;
    } finally {
        URL.revokeObjectURL(url);
    }
}
