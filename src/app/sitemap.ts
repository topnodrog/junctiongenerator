import type { MetadataRoute } from "next";
import { BLOG_POSTS } from "@/lib/blogPosts";

const base = "https://junctiongenerator.net";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...["/", "/review", "/community", "/blog", "/testnet", "/downloads", "/whitepaper"].map(path => ({ url: base + path })),
    ...BLOG_POSTS.map(post => ({ url: base + "/blog/" + post.slug, lastModified: new Date(post.dateISO) })),
  ];
}
