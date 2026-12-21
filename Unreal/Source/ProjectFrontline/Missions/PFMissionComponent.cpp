#include "Missions/PFMissionComponent.h"

#include "ProjectFrontline.h"

UPFMissionComponent::UPFMissionComponent()
{
	PrimaryComponentTick.bCanEverTick = false;
	SetIsReplicatedByDefault(true);
	MissionName = FText::FromString(TEXT("Operation Blackout"));
}

int32 UPFMissionComponent::AddObjective(EPFObjectiveType Type, const FText& Description, int32 Required, FVector Location, FName TargetTag, bool bOptional)
{
	FPFObjective Objective;
	Objective.Type = Type;
	Objective.Description = Description;
	Objective.Required = FMath::Max(1, Required);
	Objective.Location = Location;
	Objective.TargetTag = TargetTag;
	Objective.bOptional = bOptional;

	const int32 Index = Objectives.Add(Objective);
	OnObjectiveUpdated.Broadcast(Index, 0);
	EvaluateCompletion();
	return Index;
}

bool UPFMissionComponent::ReportProgress(EPFObjectiveType Type, int32 Amount, FName TargetTag)
{
	bool bAnyCompleted = false;

	for (int32 Index = 0; Index < Objectives.Num(); ++Index)
	{
		FPFObjective& Objective = Objectives[Index];
		if (Objective.bComplete || Objective.Type != Type)
		{
			continue;
		}
		// An objective with a tag only accepts matching reports.
		if (!Objective.TargetTag.IsNone() && Objective.TargetTag != TargetTag)
		{
			continue;
		}

		Objective.Progress = FMath::Min(Objective.Required, Objective.Progress + FMath::Max(0, Amount));
		OnObjectiveUpdated.Broadcast(Index, Objective.Progress);

		if (Objective.Progress >= Objective.Required)
		{
			Objective.bComplete = true;
			bAnyCompleted = true;
			UE_LOG(LogFrontline, Log, TEXT("Objective complete: %s"), *Objective.Description.ToString());
		}

		// Only the first matching objective of that type advances, so a single
		// kill cannot tick two "eliminate" objectives at once.
		break;
	}

	EvaluateCompletion();
	return bAnyCompleted;
}

void UPFMissionComponent::ResetMission()
{
	for (FPFObjective& Objective : Objectives)
	{
		Objective.Progress = 0;
		Objective.bComplete = false;
	}
	for (int32 Index = 0; Index < Objectives.Num(); ++Index)
	{
		OnObjectiveUpdated.Broadcast(Index, 0);
	}
}

int32 UPFMissionComponent::GetActiveObjectiveIndex() const
{
	for (int32 Index = 0; Index < Objectives.Num(); ++Index)
	{
		if (!Objectives[Index].bComplete)
		{
			return Index;
		}
	}
	return INDEX_NONE;
}

bool UPFMissionComponent::IsComplete() const
{
	for (const FPFObjective& Objective : Objectives)
	{
		if (!Objective.bComplete && !Objective.bOptional)
		{
			return false;
		}
	}
	return Objectives.Num() > 0;
}

void UPFMissionComponent::EvaluateCompletion()
{
	if (IsComplete())
	{
		OnMissionCompleted.Broadcast();
	}
}
