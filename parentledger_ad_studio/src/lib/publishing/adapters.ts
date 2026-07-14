/**
 * Future social publishing adapters.
 * These are intentionally non-functional placeholders until platform credentials
 * and approvals are configured.
 */

export interface SocialPublisher {
  name: string;
  publish(input: {
    videoPath: string;
    caption: string;
    hashtags: string[];
    scheduledAt?: Date;
  }): Promise<{ externalPostId: string; postUrl?: string }>;
}

export class MetaContentPublishingAdapter implements SocialPublisher {
  name = "Meta Content Publishing";
  async publish(): Promise<{ externalPostId: string }> {
    // TODO: Implement after Meta app review and page token setup.
    throw new Error("Meta Content Publishing is not configured yet.");
  }
}

export class TikTokContentPostingAdapter implements SocialPublisher {
  name = "TikTok Content Posting";
  async publish(): Promise<{ externalPostId: string }> {
    // TODO: Implement after TikTok developer approval.
    throw new Error("TikTok Content Posting is not configured yet.");
  }
}

export class YouTubeDataApiAdapter implements SocialPublisher {
  name = "YouTube Data API";
  async publish(): Promise<{ externalPostId: string }> {
    // TODO: Implement after YouTube OAuth and channel linking.
    throw new Error("YouTube Data API publishing is not configured yet.");
  }
}

export class BufferSchedulerAdapter implements SocialPublisher {
  name = "Buffer Scheduler";
  async publish(): Promise<{ externalPostId: string }> {
    // TODO: Implement after Buffer API credentials are provided.
    throw new Error("Buffer scheduler is not configured yet.");
  }
}
