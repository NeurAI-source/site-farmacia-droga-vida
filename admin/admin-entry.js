// Explicit preview flag; production build remains on the existing entry until
// all writers and publication are migrated together.
import { config } from '../public-config.js';
if(config.relationalPreview===true)await import('./catalog-relational-panel.js');
else await import('./admin.js');
