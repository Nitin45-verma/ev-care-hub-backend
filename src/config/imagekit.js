import ImageKit from "imagekit";
import { HttpError } from "../middlewares/errorHandler.js";

let cachedClient = null;
let testClientOverride = null;

export function setImageKitClientForTest(client) {
  testClientOverride = client;
}

export function getImageKitClient() {
  if (testClientOverride) {
    return testClientOverride;
  }

  if (cachedClient) {
    return cachedClient;
  }

  const publicKey = process.env.IMAGEKIT_PUBLIC_KEY?.trim();
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY?.trim();
  const urlEndpoint = process.env.IMAGEKIT_URL_ENDPOINT?.trim();

  if (!publicKey || !privateKey || !urlEndpoint) {
    throw new HttpError(
      500,
      "IMAGEKIT_NOT_CONFIGURED",
      "ImageKit environment variables are not configured"
    );
  }

  cachedClient = new ImageKit({
    publicKey,
    privateKey,
    urlEndpoint,
  });

  return cachedClient;
}

export async function uploadImageToImageKit({
  buffer,
  fileName,
  folder = "/ev-care-hub/parts",
}) {
  const client = getImageKitClient();
  const result = await client.upload({
    file: buffer,
    fileName,
    folder,
    useUniqueFileName: true,
  });

  return {
    url: result.url,
    fileId: result.fileId,
    name: result.name,
  };
}

export async function deleteImageFromImageKit(fileId) {
  const client = getImageKitClient();
  await client.deleteFile(fileId);
}
