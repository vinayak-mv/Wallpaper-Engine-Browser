use reqwest::Url;
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Deserialize)]
pub struct BrowseQuery {
    pub search: String,
    pub sort: String,
    pub page: u32,
    pub tags: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Item {
    pub publishedfileid: String,
    pub title: String,
    #[serde(default)]
    pub preview_url: String,
    #[serde(default)]
    pub creator: String,
    #[serde(default)]
    pub subscriptions: u64,
    #[serde(default)]
    pub total_votes: u64,
    #[serde(default)]
    pub star_rating: i32,
    #[serde(default)]
    pub file_size: String,
    #[serde(default)]
    pub time_updated: u64,
    #[serde(default)]
    pub tags: Vec<Tag>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Tag {
    pub tag: String,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Listing {
    pub total_count: u64,
    pub total_pages: u32,
    pub results: Vec<Item>,
}

pub fn browse_url(query: &BrowseQuery) -> Result<Url, String> {
    if !(1..=1000).contains(&query.page)
        || query.search.len() > 500
        || query.tags.len() > 12
        || query.tags.iter().any(|t| t.len() > 100)
    {
        return Err("Invalid search parameters.".into());
    }
    if !["trend", "mostrecent", "totaluniquesubscribers", "toprated"].contains(&query.sort.as_str())
    {
        return Err("Invalid sort order.".into());
    }
    let mut url = Url::parse("https://steamcommunity.com/workshop/browse/").unwrap();
    {
        let mut params = url.query_pairs_mut();
        params.extend_pairs([
            ("appid", "431960"),
            ("section", "readytouseitems"),
            ("l", "english"),
            ("browsesort", &query.sort),
            ("searchtext", &query.search),
            ("numperpage", "30"),
            ("days", "7"),
        ]);
        params.append_pair("p", &query.page.to_string());
        for tag in &query.tags {
            params.append_pair("requiredtags[]", tag);
        }
    }
    Ok(url)
}

// Steam hydrates its public listing from JSON embedded in the HTML. Some
// branches (currently renderContext.queryData) are themselves JSON strings.
fn find_listing(value: &Value, depth: usize) -> Option<Listing> {
    if depth > 32 {
        return None;
    }
    if value.get("total_count").is_some() && value.get("results").is_some() {
        return serde_json::from_value(value.clone()).ok();
    }
    match value {
        Value::String(text) if text.starts_with('{') || text.starts_with('[') => {
            serde_json::from_str::<Value>(text)
                .ok()
                .and_then(|v| find_listing(&v, depth + 1))
        }
        Value::Object(map) => map.values().find_map(|v| find_listing(v, depth + 1)),
        Value::Array(values) => values.iter().find_map(|v| find_listing(v, depth + 1)),
        _ => None,
    }
}

pub fn parse_listing(html: &str) -> Result<Listing, String> {
    let document = Html::parse_document(html);
    let selector = Selector::parse("script#valve-ssr-data").unwrap();
    let listing = document.select(&selector).next()
        .and_then(|script| serde_json::from_str::<Value>(&script.inner_html()).ok())
        .and_then(|data| find_listing(&data, 0))
        .ok_or_else(|| "Steam returned an unexpected page. Its listing format may have changed. Try again or open Steam Workshop in your browser.".into());
    listing
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_real_steam_data_through_nested_json() {
        let fixture: Value =
            serde_json::from_str(include_str!("../fixtures/listing.json")).unwrap();
        let root = serde_json::json!({"renderContext": {"queryData": serde_json::json!({"queries": [{"state": {"data": fixture}}]}).to_string()}});
        let html =
            format!("<script id=\"valve-ssr-data\" type=\"application/json\">{root}</script>");
        let listing = parse_listing(&html).unwrap();
        assert_eq!(listing.results.len(), 2);
        assert_eq!(listing.results[0].publishedfileid, "3849018998");
        assert_eq!(listing.total_count, 2969233);
    }

    #[test]
    fn distinguishes_empty_results_from_changed_markup() {
        assert!(parse_listing("<html>Sign in</html>").is_err());
        assert!(parse_listing(
            r#"<script id="valve-ssr-data">{"total_count":0,"total_pages":0,"results":[]}</script>"#
        )
        .unwrap()
        .results
        .is_empty());
    }

    #[test]
    fn encodes_search_and_filters_as_query_parameters() {
        let url = browse_url(&BrowseQuery {
            search: "rain & snow 日本".into(),
            sort: "trend".into(),
            page: 2,
            tags: vec!["Audio responsive".into()],
        })
        .unwrap();
        assert!(url
            .query_pairs()
            .any(|(k, v)| k == "searchtext" && v == "rain & snow 日本"));
        assert!(url
            .query_pairs()
            .any(|(k, v)| k == "requiredtags[]" && v == "Audio responsive"));
    }
}
