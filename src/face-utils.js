// 开源InsightFace人脸识别封装，带活体检测，100%免费无限制
import * as insightFace from '@insightface/wasm';

let modelLoaded = false;
// 初始化人脸识别模型（国内CDN，无需翻墙）
export const initFaceModel = async () => {
  if (modelLoaded) return true;
  try {
    await insightFace.init({
      modelPath: 'https://cdn.jsdelivr.net/npm/@insightface/models@0.5.0/ms1mv3_arcface_r18/',
      wasmPath: 'https://cdn.jsdelivr.net/npm/@insightface/wasm@0.5.0/dist/',
    });
    modelLoaded = true;
    console.log('人脸识别模型加载成功');
    return true;
  } catch (error) {
    console.error('模型加载失败', error);
    return false;
  }
};

// 提取人脸特征值（用于人脸录入）
export const extractFaceFeature = async (videoElement) => {
  if (!modelLoaded) await initFaceModel();
  try {
    const result = await insightFace.detect(videoElement, { extractFeature: true });
    if (result.length === 0) throw new Error('未检测到人脸，请正对摄像头');
    if (result.length > 1) throw new Error('检测到多个人脸，请保持单人在画面中');
    // 活体检测，防止照片/视频代签
    const livenessScore = result[0].liveness || 0;
    if (livenessScore < 0.7) throw new Error('活体检测未通过，请确保是真人操作');
    return result[0].feature;
  } catch (error) {
    throw error;
  }
};

// 人脸比对（签到核验，相似度>0.7即为本人）
export const compareFace = async (videoElement, targetFeature) => {
  if (!modelLoaded) await initFaceModel();
  try {
    const currentFeature = await extractFaceFeature(videoElement);
    // 计算余弦相似度
    const similarity = currentFeature.reduce((sum, val, idx) => sum + val * targetFeature[idx], 0);
    return {
      isMatch: similarity > 0.7,
      similarity: similarity,
    };
  } catch (error) {
    throw error;
  }
};