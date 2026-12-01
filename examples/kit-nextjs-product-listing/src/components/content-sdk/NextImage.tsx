'use client';

import type React from 'react';
import { NextImage as SdkNextImage } from '@sitecore-content-sdk/nextjs';

// Matches nothing, so the SDK keeps `/-/media/` URLs as they are instead of
// rewriting them to `/-/jssmedia/` (see `replaceMediaUrlPrefix` in the Content SDK).
const KEEP_MEDIA_URL_PREFIX = /(?!)/;

type NextImageProps = React.ComponentProps<typeof SdkNextImage>;

export const NextImage: React.FC<NextImageProps> = (props) => (
  <SdkNextImage mediaUrlPrefix={KEEP_MEDIA_URL_PREFIX} {...props} />
);
