// Named re-exports stop the build when the packages are missing, before the provider can name the install command.
import * as s3 from '@aws-sdk/client-s3';
import * as presigner from '@aws-sdk/s3-request-presigner';

export const CreateMultipartUploadCommand = s3.CreateMultipartUploadCommand;
export const UploadPartCommand = s3.UploadPartCommand;
export const CompleteMultipartUploadCommand = s3.CompleteMultipartUploadCommand;
export const AbortMultipartUploadCommand = s3.AbortMultipartUploadCommand;
export const PutObjectCommand = s3.PutObjectCommand;
export const GetObjectCommand = s3.GetObjectCommand;
export const HeadObjectCommand = s3.HeadObjectCommand;
export const DeleteObjectCommand = s3.DeleteObjectCommand;
export const getSignedUrl = presigner.getSignedUrl;
