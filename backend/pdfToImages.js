import { fromPath } from "pdf2pic";
import fs from "fs";

export async function pdfToImages(pdfPath) {
  const convert = fromPath(pdfPath, {
    density: 120,
    saveFilename: "page",
    savePath: "./vision_pages",
    format: "png",
    width: 1000,
    height: 1400
  });

  if (!fs.existsSync("./vision_pages")) {
    fs.mkdirSync("./vision_pages");
  }

  const pages = await convert.bulk([1, 2, 3]);

  return pages.map(p => p.path);
}
