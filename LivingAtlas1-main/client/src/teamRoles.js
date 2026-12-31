export const teamRoles = {
    viewer: {
        name: 'Viewer',
        summary: 'View the project without editing it.',
    },
    editor: {
        name: 'Research editor',
        summary: 'Edit the 15 research fields, including the study design, datasets and publications.',
    },
    project_editor: {
        name: 'Project editor',
        summary: 'Edit research plus the title, author, contact email, organization, funding and description.',
    },
};

const projectDetailKeys = ['title', 'name', 'contact_email', 'org', 'funding', 'description'];

export function projectDetails(values) {
    const fields = Object.fromEntries(projectDetailKeys.map(key => [key, values?.[key] ?? '']));
    fields.contact_email = values?.contact_email ?? values?.email ?? '';
    return fields;
}
