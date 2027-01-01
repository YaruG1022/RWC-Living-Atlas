import React from 'react';
import Modal from 'react-modal';
import { SHOW_LEGACY_ORGANIZATION_LOGO } from './branding';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
    faPlay,
    faMapLocationDot,
    faClone,
    faChartColumn,
    faSearch,
    faWater,
    faCommentDots,
    faBell,
    faObjectGroup,
    faMap,
    faUser,
    faEarthAmericas,
    faQuestion,
    faChevronDown,
    faTimes,
    faInfoCircle,
} from '@fortawesome/free-solid-svg-icons';

// Visual examples of the app controls; they do not navigate away from the guide.
const SidebarIcon = ({ icon }) => (
    <span className="onboarding-sidebar-icon" aria-hidden="true">
        <FontAwesomeIcon icon={icon} />
    </span>
);

const PanelIcon = ({ icon }) => (
    <span className={`onboarding-panel-icon${icon === faPlay ? " onboarding-panel-icon--play" : ""}`} aria-hidden="true">
        <FontAwesomeIcon icon={icon} />
    </span>
);

const GuideSection = ({ title, initiallyOpen = false, children }) => (
    <details className="onboarding-section" open={initiallyOpen}>
        <summary>
            <h3>{title}</h3>
            <FontAwesomeIcon icon={faChevronDown} className="onboarding-section-chevron" />
        </summary>
        <div className="onboarding-section-content">{children}</div>
    </details>
);

function GeneralOnboardingModal({ isOpen, onClose, onPlay }) {
    return (
        <Modal
            isOpen={isOpen}
            onRequestClose={onClose}
            className="onboarding-modal"
            overlayClassName="onboarding-modal-overlay"
            contentLabel="Welcome to Living Atlas"
        >
            <div className="onboarding-modal-header">
                <div>
                    <h2>Welcome to Living Atlas</h2>
                    <p className="onboarding-modal-subtitle">Explore the guide at your own pace, or take a guided app tour.</p>
                </div>
                <button className="onboarding-modal-close" onClick={onClose} aria-label="Close"><FontAwesomeIcon icon={faTimes} /></button>
            </div>
            <div className="onboarding-modal-body">
                <GuideSection title="What is the Living Atlas?" initiallyOpen>
                    <p>The Rivers, Watersheds, Communities (RWC) Living Atlas is a web-based, map-focused platform for gathering, viewing, and sharing environmental research and stories about the Pacific Northwest, with a focus on water quality in the Columbia River Basin. Built with <strong>Rivers, Watersheds, Communities (RWC)</strong> at Washington State University, it brings fragmented environmental datasets together into one interactive, public-facing map.</p>
                </GuideSection>

                <GuideSection title="What Can You Do Here?">
                    <ul className="onboarding-feature-list">
                        <li><SidebarIcon icon={faMapLocationDot} /><span><strong>Explore the interactive map</strong>: pan, zoom, and click markers, polygons, and image overlays to discover environmental resources.</span></li>
                        <li><SidebarIcon icon={faSearch} /><span><strong>Find app features</strong>: use the sidebar search to find tools by keyword and open them from the results. Use the search on the map to find places, addresses, or coordinates.</span></li>
                        <li><SidebarIcon icon={faClone} /><span><strong>Browse projects.</strong> Search by keyword, then choose Filter to combine study area, years, topic and data availability. Open a project to explore its methods and results, copy a link, cite it or export its metadata.</span></li>
                        <li><SidebarIcon icon={faChartColumn} /><span><strong>Explore research patterns.</strong> Open Research analytics for annual counts, topic and watershed breakdowns, and a density heatmap. Play the research timeline at the bottom of the map.</span></li>
                        <li><SidebarIcon icon={faEarthAmericas} /><span><strong>Load GIS layers</strong>: browse state ArcGIS services or the six regional Built-in Layers. Use each built-in layer's question-mark button for sources and coverage; filter time-aware ArcGIS layers where supported.</span></li>
                        <li><SidebarIcon icon={faObjectGroup} /><span><strong>Add custom layers</strong>: save ArcGIS layers or upload GIS ZIPs and StreamStats files, then organize them with folders, pinning, and ordering. A library-load error offers Retry without deleting saved layers.</span></li>
                        <li><SidebarIcon icon={faMap} /><span><strong>Switch basemaps</strong>: choose the background map style that best suits your needs.</span></li>
                        <li><SidebarIcon icon={faWater} /><span><strong>Delineate watersheds</strong>: show StreamStats rivers, delineate a basin, then open Save to choose a custom layer or polygon project.</span></li>
                        <li><SidebarIcon icon={faUser} /><span><strong>Sign in for more.</strong> Save searches, bookmark studies and follow public projects for updates. Find saved drafts in My Workspace. On a Public or Team only project you own, choose Manage team to invite viewers and editors.</span></li>
                        <li><SidebarIcon icon={faCommentDots} /><span><strong>Ask the AI chatbot</strong>: open RWC Living Atlas Helper from the sidebar to ask about data and app features. Switch between Sidebar and Floating in the chat header. In floating mode, open the helper from its floating handle; the sidebar chatbot button is disabled.</span></li>
                        <li><SidebarIcon icon={faBell} /><span><strong>See what's new.</strong> The bell at the bottom of the sidebar opens app updates.</span></li>
                    </ul>
                </GuideSection>

                <GuideSection title="Navigate with the Top Bar">
                    <ul>
                        <li><strong>RWC Living Atlas / Home</strong>: return to the map workspace.</li>
                        {SHOW_LEGACY_ORGANIZATION_LOGO && <li><strong>Rivers, Watersheds, Communities (RWC) logo</strong>: visit the Rivers, Watersheds, Communities (RWC) website.</li>}
                        <li><strong>About</strong>: learn about the project and its background.</li>
                        <li><strong>Contact</strong>: find project contact information.</li>
                        <li><strong>Updates</strong>: browse the full update history.</li>
                        <li><strong>User Manual</strong>: read detailed instructions for the app's tools.</li>
                        <li>After signing in, open <strong>Workspace</strong> with the folder icon to find projects, saved searches and invitations. The <strong>top bell</strong> shows your project notifications.</li>
                        <li>On smaller screens, open your avatar menu for About, Contact, Updates and User Manual.</li>
                        <li>Use <strong>Register</strong> to request access or <strong>Login</strong> to sign in. Refreshing the page restores your signed-in account. Open your avatar menu for Profile, Switch Account, and Logout. You can turn on email two-factor authentication in Profile. Administrators can suspend or resume accounts under Administration → Manage Users.</li>
                    </ul>
                </GuideSection>

                <GuideSection title="How to Start Onboarding in Each Panel">
                    <p>Open a panel, then click the circular <strong>play</strong> button <PanelIcon icon={faPlay} /> in its upper-right corner to start that panel's guided tour, where available.</p>
                </GuideSection>

                <GuideSection title="Quick Help Tip">
                    <p>The <strong>question mark</strong> <PanelIcon icon={faQuestion} /> button in a panel opens its detailed user manual. You can also ask the chatbot for help using the app.</p>
                </GuideSection>

                <GuideSection title="Take a Guided App Tour">
                    <p>Select <strong>Start App Tour</strong> below for a walkthrough of the top bar, sidebar, chatbot, and map controls. To take the tour again, click <strong>App onboarding</strong> <SidebarIcon icon={faInfoCircle} /> at the bottom of the left sidebar and select <strong>Start App Tour</strong>.</p>
                </GuideSection>
            </div>
            <div className="onboarding-modal-footer">
                <button className="onboarding-modal-play" onClick={onPlay}>
                    <FontAwesomeIcon icon={faPlay} />
                    <span>Start App Tour</span>
                </button>
                <button className="onboarding-modal-dismiss" onClick={onClose}>Got it</button>
            </div>
        </Modal>
    );
}

export default GeneralOnboardingModal;
