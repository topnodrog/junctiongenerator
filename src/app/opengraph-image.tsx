import { preview, size } from "@/lib/preview";

export { size };
export const alt = "Junction Generator | Search your docs. Keep them local.";
export const contentType = "image/png";

export default function Image() {
  return preview();
}
