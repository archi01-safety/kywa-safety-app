/** Keep native decoding for unsupported formats, animation, and camera containers. */
export async function prepareUpload(file: File): Promise<File> {
  if (!file.size || file.size > 20*1024*1024) throw new Error("사진은 각 20MB 이하로 선택하세요.");
  if (file.size < 600*1024 || !globalThis.createImageBitmap) return file;
  const header = new Uint8Array(await file.slice(0,12).arrayBuffer());
  const sig = String.fromCharCode(...header);
  if (!(header[0]===255 && header[1]===216 || sig.startsWith("\x89PNG") ||
        sig.startsWith("RIFF") && sig.slice(8)==="WEBP")) return file;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file,{imageOrientation:"from-image"});
    const {width,height}=bitmap;
    if (width*height>50_000_000 || Math.max(width,height)<=1600) return file;
    const scale=1600/Math.max(width,height);
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(width*scale));
    canvas.height=Math.max(1,Math.round(height*scale));
    const ctx=canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle="#fff";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.imageSmoothingQuality="high";
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const blob=await new Promise<Blob|null>(done=>canvas.toBlob(done,"image/jpeg",.9));
    canvas.width=canvas.height=1;
    return blob && blob.size<file.size ? new File([blob],"field.jpg",{type:blob.type}) : file;
  } catch {
    return file;
  } finally {bitmap?.close();}
}
