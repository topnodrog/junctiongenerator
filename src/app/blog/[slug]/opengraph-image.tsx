import { BLOG_POSTS, getPost } from "@/lib/blogPosts";
import { preview, size } from "@/lib/preview";

export { size };
export const alt = "Junction Generator field notes";
export const contentType = "image/png";

export function generateStaticParams() {
  return BLOG_POSTS.map(post => ({ slug: post.slug }));
}

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return preview(getPost(slug)?.title);
}
