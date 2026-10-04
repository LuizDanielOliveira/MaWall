export const STORE_MEDIA_ACCEPT='image/jpeg,image/png,image/webp,image/avif';
export const validateStoreMedia=(file:File)=>{ if(!file.type.startsWith('image/')) throw new Error('type'); };
export const storeUploadErrorKey=(failure:Error)=>failure.message || 'upload';
export async function uploadStoreMedia(_file:File,_kind:string,options:any) {
  for(const [stage,percent] of [['preparing',0],['uploading',55],['confirming',100]]) { options.signal.throwIfAborted(); options.onProgress(stage,percent); await new Promise(done=>setTimeout(done,300)); }
  return 'http://127.0.0.1:3091/test-image.svg';
}
