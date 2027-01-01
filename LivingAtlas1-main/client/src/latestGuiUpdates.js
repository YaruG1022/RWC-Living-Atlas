// Shared release notes keep the update dialog and history page in sync.
export const earlierGuiUpdateDate = '10/5/2026';

export const earlierGuiUpdates = [
    {
        title: 'Card Images and Gallery Management',
        items: [
            'Raised the image limit from 8 to 30 per card. Choose up to 6 images for the main gallery and slideshow; number 1 sets the card cover.',
            'See all images now uses smaller square thumbnails, four per row on desktop. Numbered checkboxes appear over images only in edit mode, and selected gallery images have a matching border. A new selection reuses the lowest vacant number.',
            'Moved Add New Image and Delete Selected beside Back to Learn More at the top. Refined bulk-selection circles and removed up/down sorting buttons from this screen; reorder images in the main gallery instead.',
            'Moved Image layout beside See all N images, placed gallery instructions in the all-images screen, and increased main gallery image height. Updated arrow and drag controls to Font Awesome icons and made cover badges neutral and visible only while editing.',
        ],
    },
    {
        title: 'Cards Panel and Filtering',
        items: [
            'Added an Add Card label and removed the separate marker toggle from the Cards toolbar. Map visibility remains available from the map controls.',
            'Moved Favorites into Filter By. Apply confirms category, tag, and favorites choices together; Clear resets them all.',
            'List view now has a fixed 310-pixel width with no resize handle. Grid view keeps its adjustable width, and switching repeatedly between views now restores the correct width.',
        ],
    },
    {
        title: 'Panel Headers and Chatbot',
        items: [
            'Reduced vertical space in panel headers and made their circular action buttons smaller.',
            'Resized the floating Atlas Helper window to 400 × 500 pixels, removed the beta notice paragraph, and replaced the Sidebar/Floating text button with a circular icon button.',
        ],
    },
    {
        title: 'Map Card Popups and Location Details',
        items: [
            'Resized map card popups to 275 × 250 pixels and reduced spacing around the Edit action.',
            'Moved point and multi-point coordinates into Representation. Removed coordinate input boxes from the metadata area; use Edit Coordinate in Representation to change the location.',
        ],
    },
    {
        title: 'Onboarding and User Manual',
        items: [
            'Updated guided tours, instructions, and gallery examples to match the current image, filter, panel, coordinate, and chatbot controls. Added an Atlas Helper guide and simplified the Overview label.',
            'Corrected the feature-search marker shortcut to use the current map visibility control, and added guide-navigation regression checks.',
        ],
    },
];

export const previousGuiUpdateDate = '10/11/2026';

export const previousGuiUpdates = [
    {
        title: 'Project Cards and Panel Controls',
        items: [
            'Renamed the panel to Project Cards and simplified action buttons across panels. List results now sit flush with the toolbar, with square corners and a temporary card preview on hover.',
            'Pinned cards now stay in the order they were pinned, with newer pins following earlier ones.',
        ],
    },
    {
        title: 'Card Details, Images and Attachments',
        items: [
            'Moved gallery controls inside the image area: See all images sits at the bottom left, and Image layout appears at the top right while editing. Both become clearer on hover.',
            'Added multiple-file selection and review before saving, fixed attachment downloads including text files, and added Link and File tools to the description editor.',
            'Map location now previews the actual markers, polygon or image. Click the preview to close details and locate the card on the map.',
        ],
    },
    {
        title: 'Map Tools and Basemaps',
        items: [
            'Refined map search, toolbars, zoom controls and the Z axis with compact sizing and consistent styling. Map editors sit beside the toolbar, share the same layout, and use neutral outlined marker defaults. Reduced coordinate-display height and clarified the reset-view icon.',
            'Added OpenStreetMap and USGS topographic, aerial imagery and shaded-relief basemaps without an additional API key.',
        ],
    },
    {
        title: 'User Manual and Onboarding',
        items: [
            'Updated instructions, examples and guided tours for the new card, gallery, attachment and map workflows, including multi-point creation and file insertion.',
        ],
    },
];

export const contactGuiUpdateDate = '10/13/2026';

export const contactGuiUpdates = [
    {
        title: 'Contact and RWC Branding',
        items: [
            'Updated Contact to Paccar Room 360 and j.boll@wsu.edu; removed the phone number and renamed the section Email.',
            'Replaced CEREO display text with Rivers, Watersheds, Communities (RWC) across the app, onboarding and user manual.',
            'Temporarily hid the top navigation logo link and default card logos. Cards without uploaded images show "No image"; logo assets remain available for future replacement.',
        ],
    },
];

export const manualGuiUpdateDate = '10/14/2026';
export const manualGuiUpdates = [
    {
        title: 'User Manual and Atlas Helper',
        items: [
            'Expanded manual guides and added interactive gallery layout previews, with clearer editing, deletion and slideshow instructions.',
            'Atlas Helper now follows the published manual, refreshes automatically and links to relevant chapters. Failed updates retain the last verified instructions.',
            'For icon, position and layout questions, the helper can consult matching manual screenshots when available, with text fallback. Plain-text questions avoid image calls.',
            'Improved multi-step guidance for permissions, required fields and saving changes; questions about current public Atlas data still use live data.',
        ],
    },
];

// Release dates are editorial dates, shared by both update surfaces.
export const latestGuiUpdateDate = '11/14/2026';
export const latestGuiUpdates = [
    {
        title: 'Layer Rows and In-App Dialogs',
        items: [
            'Built-in layers now use the same compact row layout as layers in state folders, while retaining color legends and information buttons.',
            'Replaced browser alerts, confirmations and name prompts with dialogs styled to match the panels. New Folder keeps empty or duplicate-name errors beside the input. Cancel or Escape leaves the action unapplied.',
            'Updated contact-email examples, sign-in restoration, image format limits, and built-in/custom-layer guidance where details were missing.',
        ],
    },
];
const novemberGuiUpdates = [
    {
        title: 'Administration and User Management',
        items: [
            'Admin pages now restore the signed-in session after a refresh. Improved User Management with search, clearer loading and error messages, and reliable role changes and user deletion.',
            'Added confirmation and safeguards for administrative actions, including protecting the last administrator account.',
        ],
    },
    {
        title: 'Built-in Layers and Layer Information',
        items: [
            'Added National Forests, Lakes & Reservoirs, Major Roads and Rivers. All six built-in overlays now load regional snapshots from the site, with no separate map-data hosting service required.',
            'Hydrological Boundaries now shows USGS HUC8 drainage areas, and City Limits shows Census incorporated cities and towns across Washington, Oregon and Idaho. Rivers separately shows major river lines and lake connections.',
            'Unified color legends, map styling, opacity, feature popups, searching, Added and Clear. Selected overlays return after switching basemaps, including raster basemaps.',
            'Replaced inline layer descriptions with small circular question-mark buttons. Information dialogs open nearby with coverage, source links and Zoom to region; they fit smaller screens and support Escape, outside-click closing and keyboard navigation.',
        ],
    },
    {
        title: 'GIS Uploads in Custom Layers',
        items: [
            'Added an Upload menu for GIS ZIP files containing a File Geodatabase or Shapefile, and StreamStats data in GeoJSON/JSON, KML or Shapefile ZIP format.',
            'Imported GIS features retain their attributes and are converted to map coordinates. Uploaded layers are saved in Custom Layers, display on the map and return after reloading.',
            'Added upload progress, actionable errors and attribute popups. Updated the manual and guided instructions for the new layer and upload workflows.',
        ],
    },
];

// Newest first. Earlier September releases remain in their existing sections.
export const guiReleases = [
    {
        date: '12/31/2026',
        groups: [
            {
                title: 'Project Comparison',
                items: [
                    'In Projects, choose Compare to check two to four studies side by side. Show only differences, view numbered sites together on the map or export the displayed rows as a CSV file.',
                    'Sign in to save a set and reopen it under Compare → Saved. Each set keeps project numbers only. The app checks current access before showing or exporting project details.',
                ],
            },
            {
                title: 'Research Timeline',
                items: [
                    'At the bottom of the map, drag the year range or play one year at a time. The map and list follow research dates. Choose whether to include undated projects.',
                    'Save a timeline range or an analytics group with your other filters in My Workspace.',
                ],
            },
            {
                title: 'Research Analytics and Heatmap',
                items: [
                    'Select the bar chart to explore research years, topics, organizations, project status and data access. See project counts and open data shares by watershed. All totals respect your access and filters.',
                    'Use the flame to show relative project density. Each project shares its weight across its sites. Switch back to markers to open project details.',
                ],
            },
        ],
    },
    {
        date: '12/25/2026',
        groups: [
            {
                title: 'Project Search by Area',
                items: [
                    'In Projects, choose Area to draw a rectangle or polygon, or set a radius around a location. You can also search a delineated watershed or a polygon layer in Custom Layers.',
                    'Combine a fixed boundary with keywords and filters. The map and list show matching projects together. Save the boundary and filters in My Workspace to run the search again.',
                ],
            },
            {
                title: 'Map Marker Clusters',
                items: [
                    'Nearby project markers now share a number. Select it to open a project or zoom in. Use the connected dots below the eye icon to switch grouping on or off.',
                ],
            },
            {
                title: 'Drafts in My Workspace',
                items: [
                    'Save multiple project drafts to your account. Choose My Workspace → Drafts → Continue on any device. Only you can open your drafts.',
                    'Unsaved edits stay in the current tab. Reselect files and images when you resume. If a newer version exists, choose Save a copy to keep both.',
                ],
            },
            {
                title: 'Project Team Roles',
                items: [
                    'Use Manage team to invite a Viewer, Research editor or Project editor, change a role or remove a member. Existing collaborators keep their research editing rights.',
                    'Research editors can change the 15 research fields. Project editors can also update the title, author, contact email, organization, funding and description. Members can leave from Collaborations.',
                ],
            },
            {
                title: 'Team-only Projects',
                items: [
                    'Choose Team only to share with accepted members and Atlas administrators. Invitees can review the title, creator and role in My Workspace → Invitations before accepting.',
                    'Switching from Public to Team only removes followers and keeps the team. Choosing Private removes members and pending invitations. Only the creator and administrators can view private projects.',
                ],
            },
        ],
    },
    {
        date: '12/16/2026',
        groups: [
            {
                title: 'My Workspace',
                items: [
                    'Sign in and open Workspace to find your projects, collaborations, saved projects and comments. Resume a draft from this tab or go straight to My layers.',
                    'Choose Save search in the Projects panel to reuse keywords and filters. Recently viewed shows up to 12 projects you can still open.',
                ],
            },
            {
                title: 'Project Updates and Notifications',
                items: [
                    'Choose Follow on another member’s public project to receive updates and new comments. On that project, choose Following to change comment notifications or unfollow.',
                    'The bell shows unread activity. Creators receive new comments and team updates. Open a notification to visit the project or discussion, and mark one or all as read.',
                ],
            },
            {
                title: 'Research Collaboration',
                items: [
                    'Creators can open Manage team on a public project and invite an Atlas member by username. In My Workspace, open Invitations to accept or decline. Find accepted projects under Collaborations and choose Edit research on the project.',
                    'Research editors can change the research fields only. If someone saves a change first, review the latest version before saving again.',
                    'Making a project private or transferring ownership ends follows, invitations and editor access. Only the creator and administrators can view a private project.',
                ],
            },
            {
                title: 'Project Gallery',
                items: ['A subtle border separates each project image from the surrounding panel.'],
            },
            {
                title: 'Azure to AWS Migration Preparation',
                items: [
                    'We prepared Living Atlas and Atlas Helper for a future move from Azure to Amazon Web Services (AWS) managed by Washington State University. We tested copying and verifying project records, images and attachments locally. No live data moved, and you do not need to upload files again.',
                ],
            },
        ],
    },
    {
        date: '12/15/2026',
        groups: [
            {
                title: 'Advanced Project Search',
                items: [
                    'Search across project titles, descriptions, tags, people, organizations and research details. Words can match different fields in the same project.',
                    'Open Filter to combine a topic, study area, researcher, organization, methodology, status or data availability. Research years match overlapping studies, regardless of when they were posted.',
                    'Remove one filter at a time or choose Clear all. The result count reflects the active filters and map scope.',
                ],
            },
            {
                title: 'Research Details',
                items: [
                    'Open Research details when creating or editing a project. The 15 optional fields cover the study period, status, area, team, research questions, methods, variables and more. New project drafts retain these details.',
                    'Describe how to obtain and reuse data. Add a license, datasets, publications and a digital object identifier (DOI). Project details now group related information and distinguish study years from posting and update dates.',
                ],
            },
            {
                title: 'Project Links and Citations',
                items: [
                    'Choose Copy link to share a stable project address. The link still works after a title change and respects project visibility.',
                    'Open Cite and choose APA or BibTeX. The Copy citation button now lines up with the format menu.',
                    'Use Export metadata for a JSON file or View on map to locate the project. The PDF download also includes research details.',
                ],
            },
            {
                title: 'Administrator Access to Private Projects',
                items: [
                    'Administrators can now view private projects, including their locations, images, attachments, linked layers and discussions. Only the creator can edit or delete a private project or manage its comments.',
                    'Other members and visitors cannot open a private project, even with its link.',
                ],
            },
        ],
    },
    {
        date: '12/12/2026',
        groups: [
            {
                title: 'Private Projects',
                items: [
                    'Private projects were restricted to the creator across search, profiles, the map, tags, photos, files, comments and linked layers. The December 15 update added read access for administrators.',
                    'New projects start as Public. Check Visibility at the top of the form or beside Submit before sharing locations, contact details or files.',
                ],
            },
            {
                title: 'Project Drafts',
                items: [
                    'The form saves a draft in this tab as you work. Choose Save draft to leave, then Add Project and Resume draft to continue. Signing out, switching accounts or closing the tab clears the draft.',
                    'Reselect files and images when you resume. Submit takes you to the first field that needs attention. If photos fail after creation, choose Retry remaining images.',
                ],
            },
            {
                title: 'Project Search and Previews',
                items: [
                    'Combine a title search with filters and see the result count. In View narrows the list to the current map area. List filters leave map markers unchanged.',
                    'Separate messages explain an empty favorites list, no matches and projects outside the map area. Choose Search everywhere to keep your filters or Try again if loading fails.',
                    'Projects without photos show a sketch of the study area or sampling sites. Project details skip empty fields and galleries.',
                ],
            },
            {
                title: 'Project Comments',
                items: [
                    'Open Comments in the project toolbar to read the discussion. Sign in to post. On public projects, the creator and administrators can delete comments.',
                ],
            },
            {
                title: 'Account Suspension',
                items: [
                    'Administrators can suspend or resume accounts in Manage Users. Suspension ends active sessions and preserves projects and comments. Users sign in again after access is restored.',
                ],
            },
            {
                title: 'Profile and Favorites Privacy',
                items: [
                    'Profile changes, favorites and saved preferences now require the correct signed-in account, including requests from older versions of the app. Favorites stay with you when you change your username.',
                ],
            },
            {
                title: 'Project Form and Tags',
                items: [
                    'Press Enter or a comma to add a tag. Tags appear below the field and use the same style in project details.',
                    'Updated Generate with AI, map and upload buttons, location icons and confirmation messages.',
                ],
            },
            {
                title: 'Azure Resource Management',
                items: [
                    'The university account now has verified Owner access to all nine Living Atlas resources in Azure. The resources stayed in place and billing did not change.',
                ],
            },
        ],
    },
    {
        date: '12/4/2026',
        groups: [
            {
                title: 'Atlas Helper Manual Updates',
                items: [
                    'Fixed an issue that prevented Atlas Helper from picking up published changes to the user manual.',
                ],
            },
        ],
    },
    {
        date: '11/25/2026',
        groups: [
            {
                title: 'Project Sign-In',
                items: [
                    'Creating and deleting projects now use the same sign-in check. If your session expires, the app asks you to sign in before creating the project.',
                ],
            },
            {
                title: 'Custom Layers Folders and ZIP Uploads',
                items: [
                    'Create Folder and ZIP uploads use your current location in Custom Layers. Each ZIP creates a folder named after the file and puts its imported layers inside.',
                    'Deleting a Custom Layers folder hides its displayed layers on the map and moves its saved layers to Root.',
                ],
            },
        ],
    },
    {
        date: '11/24/2026',
        groups: [
            {
                title: 'User Management Filters',
                items: [
                    'Filter Manage Users by role, last sign-in or date joined, and combine filters with a name or email search. On smaller screens, open Filters to see all available options.',
                    'The Last sign-in column shows the most recent recorded sign-in and can be sorted newest or oldest first.',
                ],
            },
        ],
    },
    {
        date: '11/21/2026',
        groups: [
            {
                title: 'Email Two-Factor Authentication',
                items: [
                    'Turn on two-factor authentication in Profile to require a one-time email code when you sign in or switch to that account.',
                    'After you finish signing in, the app opens the home map immediately.',
                    'If your verification email is missing, select Resend code after 60 seconds and use the code from the latest email.',
                ],
            },
            {
                title: 'User Management Online Status',
                items: [
                    'Use Online status in More filters to find Online, Offline or Unknown accounts. Online status updates while Manage Users is open and uses heartbeats from signed-in browser sessions.',
                ],
            },
            {
                title: 'Project Deletion',
                items: [
                    'Fixed project deletion failures when a title change was still unsaved, and improved messages for unavailable projects and permission errors.',
                    'Project deletion and editing now verify the signed-in account. Administrators can transfer ownership. Password reset links expire after 30 minutes and work once.',
                ],
            },
            {
                title: 'AI Description Drafts',
                items: [
                    'Choose Generate with AI beside Description when creating or editing a project to draft text from links, images, and attachments. Review and edit the draft before submitting or saving.',
                ],
            },
        ],
    },
    { date: latestGuiUpdateDate, groups: latestGuiUpdates },
    { date: '11/6/2026', groups: novemberGuiUpdates },
    {
        date: '10/26/2026',
        groups: [
            {
                title: 'Azure Services and Automatic Deployment',
                items: [
                    'Moved the main backend and Atlas Helper chatbot from Render to Azure, and updated the Netlify frontend to use the Azure services.',
                    'Set up GitHub Actions to deploy each service automatically when relevant changes reach main.',
                    'Fixed the main backend’s API documentation error and made the chatbot report the deployed version correctly.',
                ],
            },
        ],
    },
    {
        date: '10/24/2026',
        groups: [
            {
                title: 'Project Contacts and Image Uploads',
                items: [
                    'Fixed contact-email upload failures. Project contacts can use an email different from the signed-in account while ownership remains with the creator.',
                    'Improved large-image uploads with resized display copies, progress tracking and retries that keep completed uploads. Originals are preserved; supported images can be up to 50 MiB and 160 megapixels.',
                    'Added image framing, drag and zoom controls, fixed the dragging crash, and cleaned up image placeholders, upload instructions and controls.',
                ],
            },
            {
                title: 'Project Editing and Custom Layers',
                items: [
                    'Improved Custom Layers saving, library-load error messages and retry controls.',
                    'Enabled switching between Point, Polygon and Image locations in project details. Cancel restores the previous location, and Save commits the new one.',
                    'Added unsaved-change warnings when leaving project editing through Close, an outside click or Escape, including pending files and metadata edits.',
                    'Each viewer now has independent linked-layer display settings. Signed-in choices are saved per account, visitor choices stay in the browser, and one viewer’s selection does not change another’s.',
                ],
            },
            {
                title: 'Updated Guides',
                items: [
                    'Updated guided tours and manual examples for contacts, larger image uploads, framing, retries, location conversion, unsaved changes and personal linked-layer display settings.',
                ],
            },
        ],
    },
    {
        date: '10/18/2026',
        groups: [
            {
                title: 'Consistent Pages and Project Panels',
                items: [
                    'Unified account and information pages with the User Manual’s typography, blue headings, light panels and consistent controls.',
                    'Improved project panels, filters and scrollbars, with consistent Project terminology, compact actions and a Filter menu that stays visible beside narrow panels.',
                ],
            },
            {
                title: 'Watershed and Detail Controls',
                items: [
                    'Improved watershed tools with an immediate pour-point preview, coordinates, cancellation and clearing, and a compact menu for saving basins as custom layers or polygons.',
                    'Refined project-detail controls and unsaved-change notices, and matched Help, Tutorial and Close buttons to the rest of the interface.',
                ],
            },
            {
                title: 'Release Notes, Guides and Atlas Helper',
                items: [
                    'Updated release notes, guided tours and the user manual to match the interface changes, and confirmed Atlas Helper uses the latest published manual.',
                ],
            },
        ],
    },
    { date: manualGuiUpdateDate, groups: manualGuiUpdates },
    { date: contactGuiUpdateDate, groups: contactGuiUpdates },
    { date: previousGuiUpdateDate, groups: previousGuiUpdates },
    { date: earlierGuiUpdateDate, groups: earlierGuiUpdates },
];
