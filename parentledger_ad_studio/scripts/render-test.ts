import path from "node:path";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { defaultCompositionProps } from "../src/remotion/compositions";

async function main() {
  const entry = path.resolve(process.cwd(), "src/remotion/index.ts");
  const serveUrl = await bundle({ entryPoint: entry });
  const composition = await selectComposition({
    serveUrl,
    id: "RealUserStory",
    inputProps: defaultCompositionProps,
  });
  const outputLocation = path.resolve(
    process.cwd(),
    "storage/renders/render-test.mp4",
  );
  await renderMedia({
    composition,
    serveUrl,
    codec: "h264",
    outputLocation,
    inputProps: defaultCompositionProps,
  });
  console.log(`Wrote ${outputLocation}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
