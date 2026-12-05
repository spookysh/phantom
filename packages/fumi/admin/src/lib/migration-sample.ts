import type { DetectedSeoPlugin } from "./wp-types"

export function seoPluginLabel(plugin: DetectedSeoPlugin): string {
  switch (plugin) {
    case "yoast":
      return "Yoast SEO"
    case "rankmath":
      return "Rank Math"
    case "aioseo":
      return "All in One SEO"
    case "mixed":
      return "Multiple SEO Plugins"
    case "none":
      return "None detected"
  }
}

export function seoPluginBadgeTone(
  plugin: DetectedSeoPlugin
): "success" | "info" | "warning" | "default" {
  switch (plugin) {
    case "yoast":
    case "rankmath":
    case "aioseo":
      return "success"
    case "mixed":
      return "info"
    case "none":
      return "default"
  }
}

export const SAMPLE_MIGRATION_WXR_XML = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0"
  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:wfw="http://wellformedweb.org/CommentAPI/"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:wp="http://wordpress.org/export/1.2/"
>
<channel>
  <title>Legacy WordPress Magazine</title>
  <link>https://legacy.example.org</link>
  <description>Migrating from monolithic LAMP to Fumi CMS</description>
  <wp:wxr_version>1.2</wp:wxr_version>
  <wp:base_site_url>https://legacy.example.org</wp:base_site_url>
  <wp:base_blog_url>https://legacy.example.org</wp:base_blog_url>

  <wp:author>
    <wp:author_id>1</wp:author_id>
    <wp:author_login><![CDATA[editor]]></wp:author_login>
    <wp:author_email><![CDATA[editor@legacy.example.org]]></wp:author_email>
    <wp:author_display_name><![CDATA[Legacy Editor]]></wp:author_display_name>
  </wp:author>

  <wp:category>
    <wp:term_id>10</wp:term_id>
    <wp:category_nicename><![CDATA[engineering]]></wp:category_nicename>
    <wp:cat_name><![CDATA[Engineering]]></wp:cat_name>
  </wp:category>
  <wp:tag>
    <wp:term_id>11</wp:term_id>
    <wp:tag_slug><![CDATA[edge-migration]]></wp:tag_slug>
    <wp:tag_name><![CDATA[Edge Migration]]></wp:tag_name>
  </wp:tag>

  <item>
    <title>Migrating WordPress to Fumi CMS in 60 Seconds</title>
    <link>https://legacy.example.org/migrating-wordpress-edge/</link>
    <dc:creator><![CDATA[editor]]></dc:creator>
    <content:encoded><![CDATA[<!-- wp:paragraph --><p>We moved our entire editorial archive from <a href="https://legacy.example.org/about-legacy/">legacy hosting</a> to Fumi CMS port-backed storage with zero downtime.</p><!-- /wp:paragraph -->]]></content:encoded>
    <excerpt:encoded><![CDATA[Zero-downtime WXR + Yoast SEO + ACF migration guide.]]></excerpt:encoded>
    <wp:post_id>101</wp:post_id>
    <wp:post_date><![CDATA[2026-10-15 10:00:00]]></wp:post_date>
    <wp:post_name><![CDATA[migrating-wordpress-edge]]></wp:post_name>
    <wp:status><![CDATA[publish]]></wp:status>
    <wp:post_type><![CDATA[post]]></wp:post_type>
    <category domain="category" nicename="engineering"><![CDATA[Engineering]]></category>
    <category domain="post_tag" nicename="edge-migration"><![CDATA[Edge Migration]]></category>
    <wp:postmeta>
      <wp:meta_key><![CDATA[_yoast_wpseo_title]]></wp:meta_key>
      <wp:meta_value><![CDATA[60-Second WordPress Edge Migration | Spooky]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[_yoast_wpseo_metadesc]]></wp:meta_key>
      <wp:meta_value><![CDATA[Auto-mapped Yoast SEO metadata migrated cleanly into Fumi CMS.]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[_yoast_wpseo_canonical]]></wp:meta_key>
      <wp:meta_value><![CDATA[https://legacy.example.org/migrating-wordpress-edge/]]></wp:meta_value>
    </wp:postmeta>
    <wp:comment>
      <wp:comment_id>501</wp:comment_id>
      <wp:comment_author><![CDATA[Jordan Rivera]]></wp:comment_author>
      <wp:comment_author_email><![CDATA[jordan@example.org]]></wp:comment_author_email>
      <wp:comment_date><![CDATA[2026-10-16 09:30:00]]></wp:comment_date>
      <wp:comment_content><![CDATA[Incredible speed boost after moving off legacy PHP hosting!]]></wp:comment_content>
      <wp:comment_approved><![CDATA[1]]></wp:comment_approved>
    </wp:comment>
  </item>

  <item>
    <title>About Legacy Magazine</title>
    <link>https://legacy.example.org/about-legacy/</link>
    <dc:creator><![CDATA[editor]]></dc:creator>
    <content:encoded><![CDATA[<!-- wp:paragraph --><p>Independent engineering journalism since 2018.</p><!-- /wp:paragraph -->]]></content:encoded>
    <wp:post_id>102</wp:post_id>
    <wp:post_date><![CDATA[2026-10-10 08:00:00]]></wp:post_date>
    <wp:post_name><![CDATA[about-legacy]]></wp:post_name>
    <wp:status><![CDATA[publish]]></wp:status>
    <wp:post_type><![CDATA[page]]></wp:post_type>
    <wp:postmeta>
      <wp:meta_key><![CDATA[_yoast_wpseo_title]]></wp:meta_key>
      <wp:meta_value><![CDATA[About Legacy Magazine]]></wp:meta_value>
    </wp:postmeta>
  </item>

  <item>
    <title>Spooky Edge Appliance X1</title>
    <link>https://legacy.example.org/product/spooky-edge-appliance-x1/</link>
    <dc:creator><![CDATA[editor]]></dc:creator>
    <content:encoded><![CDATA[<!-- wp:paragraph --><p>Compact ARM64 edge compute appliance with ACF repeater specifications.</p><!-- /wp:paragraph -->]]></content:encoded>
    <wp:post_id>103</wp:post_id>
    <wp:post_date><![CDATA[2026-10-18 14:20:00]]></wp:post_date>
    <wp:post_name><![CDATA[spooky-edge-appliance-x1]]></wp:post_name>
    <wp:status><![CDATA[publish]]></wp:status>
    <wp:post_type><![CDATA[product]]></wp:post_type>
    <wp:postmeta>
      <wp:meta_key><![CDATA[sku]]></wp:meta_key>
      <wp:meta_value><![CDATA[SPK-X1-EDGE]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[_sku]]></wp:meta_key>
      <wp:meta_value><![CDATA[field_product_sku]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[price]]></wp:meta_key>
      <wp:meta_value><![CDATA[499]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[_price]]></wp:meta_key>
      <wp:meta_value><![CDATA[field_product_price]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[specs]]></wp:meta_key>
      <wp:meta_value><![CDATA[2]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[_specs]]></wp:meta_key>
      <wp:meta_value><![CDATA[field_product_specs]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[specs_0_label]]></wp:meta_key>
      <wp:meta_value><![CDATA[Processor]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[specs_0_value]]></wp:meta_key>
      <wp:meta_value><![CDATA[ARM64 16-Core]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[specs_1_label]]></wp:meta_key>
      <wp:meta_value><![CDATA[Memory]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key><![CDATA[specs_1_value]]></wp:meta_key>
      <wp:meta_value><![CDATA[32 GB ECC]]></wp:meta_value>
    </wp:postmeta>
  </item>
</channel>
</rss>`

export const SAMPLE_MIGRATION_ACF_JSON = JSON.stringify(
  [
    {
      key: "group_product_specs",
      title: "Product Specifications",
      fields: [
        {
          key: "field_product_sku",
          label: "SKU",
          name: "sku",
          type: "text",
          required: 1
        },
        {
          key: "field_product_price",
          label: "Price (USD)",
          name: "price",
          type: "number"
        },
        {
          key: "field_product_specs",
          label: "Hardware Specs",
          name: "specs",
          type: "repeater",
          sub_fields: [
            {
              key: "field_spec_label",
              label: "Label",
              name: "label",
              type: "text"
            },
            {
              key: "field_spec_value",
              label: "Value",
              name: "value",
              type: "text"
            }
          ]
        }
      ],
      location: [
        [
          {
            param: "post_type",
            operator: "==",
            value: "product"
          }
        ]
      ],
      active: true
    }
  ],
  null,
  2
)
