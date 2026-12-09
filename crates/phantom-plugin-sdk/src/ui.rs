//! Deterministic `@effect/ui` (`#ui/*`) AST builders producing JSON matching `PluginUiScreen` 1:1.
//! Zero raw HTML or JavaScript — plugins emit typed component trees rendered exclusively by `#ui/*`.

use alloc::string::{String, ToString};
use alloc::vec::Vec;
use crate::json::push_json_str;

#[derive(Debug, Clone)]
pub struct ActionButton {
    pub label: String,
    pub action_id: String,
    pub variant: Option<String>,
}

impl ActionButton {
    pub fn new(label: impl Into<String>, action_id: impl Into<String>) -> Self {
        Self {
            label: label.into(),
            action_id: action_id.into(),
            variant: None,
        }
    }

    pub fn variant(mut self, variant: impl Into<String>) -> Self {
        self.variant = Some(variant.into());
        self
    }

    fn write_json(&self, out: &mut String) {
        out.push_str("{\"label\":");
        push_json_str(out, &self.label);
        out.push_str(",\"actionId\":");
        push_json_str(out, &self.action_id);
        if let Some(v) = &self.variant {
            out.push_str(",\"variant\":");
            push_json_str(out, v);
        }
        out.push('}');
    }
}

#[derive(Debug, Clone)]
pub struct SelectOption {
    pub value: String,
    pub label: String,
}

impl SelectOption {
    pub fn new(value: impl Into<String>, label: impl Into<String>) -> Self {
        Self {
            value: value.into(),
            label: label.into(),
        }
    }
}

#[derive(Debug, Clone)]
pub enum FormField {
    Input {
        name: String,
        value: String,
        placeholder: Option<String>,
        size: Option<String>,
    },
    Textarea {
        name: String,
        value: String,
        rows: Option<u32>,
        placeholder: Option<String>,
    },
    Select {
        name: String,
        value: String,
        options: Vec<SelectOption>,
    },
    Checkbox {
        name: String,
        checked: bool,
        label: String,
    },
}

impl FormField {
    pub fn input(name: impl Into<String>, value: impl Into<String>) -> Self {
        Self::Input {
            name: name.into(),
            value: value.into(),
            placeholder: None,
            size: Some("regular".into()),
        }
    }

    pub fn input_sized(
        name: impl Into<String>,
        value: impl Into<String>,
        placeholder: impl Into<String>,
        size: impl Into<String>,
    ) -> Self {
        Self::Input {
            name: name.into(),
            value: value.into(),
            placeholder: Some(placeholder.into()),
            size: Some(size.into()),
        }
    }

    pub fn textarea(
        name: impl Into<String>,
        value: impl Into<String>,
        rows: u32,
        placeholder: impl Into<String>,
    ) -> Self {
        Self::Textarea {
            name: name.into(),
            value: value.into(),
            rows: Some(rows),
            placeholder: Some(placeholder.into()),
        }
    }

    pub fn select(
        name: impl Into<String>,
        value: impl Into<String>,
        options: Vec<SelectOption>,
    ) -> Self {
        Self::Select {
            name: name.into(),
            value: value.into(),
            options,
        }
    }

    pub fn checkbox(
        name: impl Into<String>,
        checked: bool,
        label: impl Into<String>,
    ) -> Self {
        Self::Checkbox {
            name: name.into(),
            checked,
            label: label.into(),
        }
    }

    fn write_json(&self, out: &mut String) {
        match self {
            FormField::Input {
                name,
                value,
                placeholder,
                size,
            } => {
                out.push_str("{\"_tag\":\"Input\",\"name\":");
                push_json_str(out, name);
                out.push_str(",\"value\":");
                push_json_str(out, value);
                if let Some(p) = placeholder {
                    out.push_str(",\"placeholder\":");
                    push_json_str(out, p);
                }
                if let Some(s) = size {
                    out.push_str(",\"size\":");
                    push_json_str(out, s);
                }
                out.push('}');
            }
            FormField::Textarea {
                name,
                value,
                rows,
                placeholder,
            } => {
                out.push_str("{\"_tag\":\"Textarea\",\"name\":");
                push_json_str(out, name);
                out.push_str(",\"value\":");
                push_json_str(out, value);
                if let Some(r) = rows {
                    out.push_str(",\"rows\":");
                    out.push_str(&r.to_string());
                }
                if let Some(p) = placeholder {
                    out.push_str(",\"placeholder\":");
                    push_json_str(out, p);
                }
                out.push('}');
            }
            FormField::Select {
                name,
                value,
                options,
            } => {
                out.push_str("{\"_tag\":\"Select\",\"name\":");
                push_json_str(out, name);
                out.push_str(",\"value\":");
                push_json_str(out, value);
                out.push_str(",\"options\":[");
                for (i, opt) in options.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str("{\"value\":");
                    push_json_str(out, &opt.value);
                    out.push_str(",\"label\":");
                    push_json_str(out, &opt.label);
                    out.push('}');
                }
                out.push_str("]}");
            }
            FormField::Checkbox {
                name,
                checked,
                label,
            } => {
                out.push_str("{\"_tag\":\"Checkbox\",\"name\":");
                push_json_str(out, name);
                out.push_str(",\"checked\":");
                out.push_str(if *checked { "true" } else { "false" });
                out.push_str(",\"label\":");
                push_json_str(out, label);
                out.push('}');
            }
        }
    }
}

#[derive(Debug, Clone)]
pub struct FormRow {
    pub label: String,
    pub description: Option<String>,
    pub field: FormField,
}

impl FormRow {
    pub fn new(label: impl Into<String>, field: FormField) -> Self {
        Self {
            label: label.into(),
            description: None,
            field,
        }
    }

    pub fn description(mut self, desc: impl Into<String>) -> Self {
        self.description = Some(desc.into());
        self
    }
}

#[derive(Debug, Clone)]
pub struct ListTableRowAction {
    pub label: String,
    pub action_id: String,
    pub tone: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ListTableRow {
    pub cells: Vec<String>,
    pub action: Option<ListTableRowAction>,
}

impl ListTableRow {
    pub fn new(cells: Vec<String>) -> Self {
        Self {
            cells,
            action: None,
        }
    }

    pub fn with_action(
        mut self,
        label: impl Into<String>,
        action_id: impl Into<String>,
        tone: impl Into<String>,
    ) -> Self {
        self.action = Some(ListTableRowAction {
            label: label.into(),
            action_id: action_id.into(),
            tone: Some(tone.into()),
        });
        self
    }
}

#[derive(Debug, Clone)]
pub struct TabItem {
    pub id: String,
    pub label: String,
}

impl TabItem {
    pub fn new(id: impl Into<String>, label: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            label: label.into(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct StatItem {
    pub label: String,
    pub value: String,
    pub badge: Option<String>,
}

impl StatItem {
    pub fn new(label: impl Into<String>, value: impl Into<String>) -> Self {
        Self {
            label: label.into(),
            value: value.into(),
            badge: None,
        }
    }

    pub fn badge(mut self, badge: impl Into<String>) -> Self {
        self.badge = Some(badge.into());
        self
    }
}

#[derive(Debug, Clone)]
pub enum UiNode {
    PageHeader {
        title: String,
        subtitle: Option<String>,
        badge: Option<String>,
        action: Option<ActionButton>,
    },
    Notice {
        tone: String,
        message: String,
    },
    Badge {
        tone: String,
        label: String,
    },
    Postbox {
        title: String,
        badge: Option<String>,
        children: Vec<UiNode>,
    },
    FormTable {
        action_id: String,
        submit_label: String,
        rows: Vec<FormRow>,
    },
    ListTable {
        columns: Vec<String>,
        rows: Vec<ListTableRow>,
        empty_text: Option<String>,
    },
    Tabs {
        active_tab: String,
        action_id: String,
        tabs: Vec<TabItem>,
    },
    StatGrid {
        items: Vec<StatItem>,
    },
    Text {
        text: String,
        muted: bool,
        code: bool,
    },
    ActionRow {
        actions: Vec<ActionButton>,
    },
}

impl UiNode {
    pub fn page_header(
        title: impl Into<String>,
        subtitle: Option<&str>,
        badge: Option<&str>,
        action: Option<ActionButton>,
    ) -> Self {
        Self::PageHeader {
            title: title.into(),
            subtitle: subtitle.map(String::from),
            badge: badge.map(String::from),
            action,
        }
    }

    pub fn notice(tone: impl Into<String>, message: impl Into<String>) -> Self {
        Self::Notice {
            tone: tone.into(),
            message: message.into(),
        }
    }

    pub fn badge(tone: impl Into<String>, label: impl Into<String>) -> Self {
        Self::Badge {
            tone: tone.into(),
            label: label.into(),
        }
    }

    pub fn postbox(title: impl Into<String>, badge: Option<&str>, children: Vec<UiNode>) -> Self {
        Self::Postbox {
            title: title.into(),
            badge: badge.map(String::from),
            children,
        }
    }

    pub fn form_table(
        action_id: impl Into<String>,
        submit_label: impl Into<String>,
        rows: Vec<FormRow>,
    ) -> Self {
        Self::FormTable {
            action_id: action_id.into(),
            submit_label: submit_label.into(),
            rows,
        }
    }

    pub fn list_table(
        columns: Vec<String>,
        rows: Vec<ListTableRow>,
        empty_text: Option<&str>,
    ) -> Self {
        Self::ListTable {
            columns,
            rows,
            empty_text: empty_text.map(String::from),
        }
    }

    pub fn tabs(
        active_tab: impl Into<String>,
        action_id: impl Into<String>,
        tabs: Vec<TabItem>,
    ) -> Self {
        Self::Tabs {
            active_tab: active_tab.into(),
            action_id: action_id.into(),
            tabs,
        }
    }

    pub fn stat_grid(items: Vec<StatItem>) -> Self {
        Self::StatGrid { items }
    }

    pub fn text(text: impl Into<String>, muted: bool, code: bool) -> Self {
        Self::Text {
            text: text.into(),
            muted,
            code,
        }
    }

    pub fn action_row(actions: Vec<ActionButton>) -> Self {
        Self::ActionRow { actions }
    }

    fn write_json(&self, out: &mut String) {
        match self {
            UiNode::PageHeader {
                title,
                subtitle,
                badge,
                action,
            } => {
                out.push_str("{\"_tag\":\"PageHeader\",\"title\":");
                push_json_str(out, title);
                if let Some(s) = subtitle {
                    out.push_str(",\"subtitle\":");
                    push_json_str(out, s);
                }
                if let Some(b) = badge {
                    out.push_str(",\"badge\":");
                    push_json_str(out, b);
                }
                if let Some(a) = action {
                    out.push_str(",\"action\":");
                    a.write_json(out);
                }
                out.push('}');
            }
            UiNode::Notice { tone, message } => {
                out.push_str("{\"_tag\":\"Notice\",\"tone\":");
                push_json_str(out, tone);
                out.push_str(",\"message\":");
                push_json_str(out, message);
                out.push('}');
            }
            UiNode::Badge { tone, label } => {
                out.push_str("{\"_tag\":\"Badge\",\"tone\":");
                push_json_str(out, tone);
                out.push_str(",\"label\":");
                push_json_str(out, label);
                out.push('}');
            }
            UiNode::Postbox {
                title,
                badge,
                children,
            } => {
                out.push_str("{\"_tag\":\"Postbox\",\"title\":");
                push_json_str(out, title);
                if let Some(b) = badge {
                    out.push_str(",\"badge\":");
                    push_json_str(out, b);
                }
                out.push_str(",\"children\":[");
                for (i, child) in children.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    child.write_json(out);
                }
                out.push_str("]}");
            }
            UiNode::FormTable {
                action_id,
                submit_label,
                rows,
            } => {
                out.push_str("{\"_tag\":\"FormTable\",\"actionId\":");
                push_json_str(out, action_id);
                out.push_str(",\"submitLabel\":");
                push_json_str(out, submit_label);
                out.push_str(",\"rows\":[");
                for (i, row) in rows.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str("{\"label\":");
                    push_json_str(out, &row.label);
                    if let Some(desc) = &row.description {
                        out.push_str(",\"description\":");
                        push_json_str(out, desc);
                    }
                    out.push_str(",\"field\":");
                    row.field.write_json(out);
                    out.push('}');
                }
                out.push_str("]}");
            }
            UiNode::ListTable {
                columns,
                rows,
                empty_text,
            } => {
                out.push_str("{\"_tag\":\"ListTable\",\"columns\":[");
                for (i, col) in columns.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    push_json_str(out, col);
                }
                out.push_str("],\"rows\":[");
                for (i, row) in rows.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str("{\"cells\":[");
                    for (j, cell) in row.cells.iter().enumerate() {
                        if j > 0 {
                            out.push(',');
                        }
                        push_json_str(out, cell);
                    }
                    out.push(']');
                    if let Some(act) = &row.action {
                        out.push_str(",\"action\":{\"label\":");
                        push_json_str(out, &act.label);
                        out.push_str(",\"actionId\":");
                        push_json_str(out, &act.action_id);
                        if let Some(t) = &act.tone {
                            out.push_str(",\"tone\":");
                            push_json_str(out, t);
                        }
                        out.push('}');
                    }
                    out.push('}');
                }
                out.push(']');
                if let Some(e) = empty_text {
                    out.push_str(",\"emptyText\":");
                    push_json_str(out, e);
                }
                out.push('}');
            }
            UiNode::Tabs {
                active_tab,
                action_id,
                tabs,
            } => {
                out.push_str("{\"_tag\":\"Tabs\",\"activeTab\":");
                push_json_str(out, active_tab);
                out.push_str(",\"actionId\":");
                push_json_str(out, action_id);
                out.push_str(",\"tabs\":[");
                for (i, tab) in tabs.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str("{\"id\":");
                    push_json_str(out, &tab.id);
                    out.push_str(",\"label\":");
                    push_json_str(out, &tab.label);
                    out.push('}');
                }
                out.push_str("]}");
            }
            UiNode::StatGrid { items } => {
                out.push_str("{\"_tag\":\"StatGrid\",\"items\":[");
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str("{\"label\":");
                    push_json_str(out, &item.label);
                    out.push_str(",\"value\":");
                    push_json_str(out, &item.value);
                    if let Some(b) = &item.badge {
                        out.push_str(",\"badge\":");
                        push_json_str(out, b);
                    }
                    out.push('}');
                }
                out.push_str("]}");
            }
            UiNode::Text { text, muted, code } => {
                out.push_str("{\"_tag\":\"Text\",\"text\":");
                push_json_str(out, text);
                if *muted {
                    out.push_str(",\"muted\":true");
                }
                if *code {
                    out.push_str(",\"code\":true");
                }
                out.push('}');
            }
            UiNode::ActionRow { actions } => {
                out.push_str("{\"_tag\":\"ActionRow\",\"actions\":[");
                for (i, act) in actions.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    act.write_json(out);
                }
                out.push_str("]}");
            }
        }
    }
}

#[derive(Debug, Clone)]
pub struct UiToast {
    pub tone: String,
    pub message: String,
}

#[derive(Debug, Clone)]
pub struct UiScreen {
    pub title: String,
    pub nodes: Vec<UiNode>,
    pub toast: Option<UiToast>,
}

impl UiScreen {
    pub fn new(title: impl Into<String>) -> Self {
        Self {
            title: title.into(),
            nodes: Vec::new(),
            toast: None,
        }
    }

    pub fn push(mut self, node: UiNode) -> Self {
        self.nodes.push(node);
        self
    }

    pub fn toast(mut self, tone: impl Into<String>, message: impl Into<String>) -> Self {
        self.toast = Some(UiToast {
            tone: tone.into(),
            message: message.into(),
        });
        self
    }

    pub fn to_json(&self) -> String {
        let mut out = String::with_capacity(512);
        out.push_str("{\"title\":");
        push_json_str(&mut out, &self.title);
        out.push_str(",\"nodes\":[");
        for (i, node) in self.nodes.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            node.write_json(&mut out);
        }
        out.push(']');
        if let Some(t) = &self.toast {
            out.push_str(",\"toast\":{\"tone\":");
            push_json_str(&mut out, &t.tone);
            out.push_str(",\"message\":");
            push_json_str(&mut out, &t.message);
            out.push('}');
        }
        out.push('}');
        out
    }
}
